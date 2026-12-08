import UIKit
import Capacitor
import WebKit
import Network
import AuthenticationServices

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        return true
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

/// Native geometry and hinge observation share one lifecycle with the web view.
class GuanlanBridgeViewController: CAPBridgeViewController {
    private let deviceProfile = DeviceProfilePlugin()
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(deviceProfile)
        // Only nested content panes scroll; the app shell and tab bar stay in place.
        webView?.scrollView.showsVerticalScrollIndicator = false
        webView?.scrollView.showsHorizontalScrollIndicator = false
        if #available(iOS 27.1, *) {
            view.addInteraction(UIHingeInteraction { [weak self] _, update in
                guard let self, let hinge = update.hinge else { return }
                self.deviceProfile.foldable = true
                self.deviceProfile.hingeOpen = hinge.status == .partiallyOpen || hinge.status == .fullyOpen
                self.deviceProfile.emitProfile()
            })
        }
    }
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        deviceProfile.emitProfile()
    }
}

@objc(DeviceProfilePlugin)
public class DeviceProfilePlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "DeviceProfilePlugin"
    public let jsName = "DeviceProfile"
    public let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "store", returnType: CAPPluginReturnPromise),CAPPluginMethod(name: "oauthListen", returnType: CAPPluginReturnPromise), CAPPluginMethod(name: "oauthState", returnType: CAPPluginReturnPromise), CAPPluginMethod(name: "oauthClose", returnType: CAPPluginReturnPromise), CAPPluginMethod(name: "openExternal", returnType: CAPPluginReturnPromise), CAPPluginMethod(name: "tvOpen", returnType: CAPPluginReturnPromise), CAPPluginMethod(name: "tvState", returnType: CAPPluginReturnPromise), CAPPluginMethod(name: "tvClose", returnType: CAPPluginReturnPromise), CAPPluginMethod(name: "getProfile", returnType: CAPPluginReturnPromise), CAPPluginMethod(name: "request", returnType: CAPPluginReturnPromise), CAPPluginMethod(name: "cancelRequest", returnType: CAPPluginReturnPromise)]
    private let durableStore = DurableStore()
    @objc public func store(_ call: CAPPluginCall) { durableStore.perform(call) }
    private let oauth = OAuthCallback()
    private var authSession: ASWebAuthenticationSession?
    private var authAttempt: UUID?
    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }
    private func closeAuthBrowser() {
        authAttempt = nil; let previous = authSession; authSession = nil; previous?.cancel()
    }
    @objc public func oauthListen(_ call: CAPPluginCall) { DispatchQueue.main.async { [weak self] in self?.closeAuthBrowser(); self?.oauth.start(state: call.getString("state") ?? "") { result in switch result { case .success(let url): call.resolve(["redirectUri": url]); case .failure: call.reject("Could not open device OAuth callback") } } } }
    @objc public func oauthState(_ call: CAPPluginCall) { DispatchQueue.main.async { [weak self] in call.resolve(self?.oauth.status(state: call.getString("state") ?? "") ?? ["state":"expired"]) } }
    @objc public func oauthClose(_ call: CAPPluginCall) { DispatchQueue.main.async { [weak self] in self?.closeAuthBrowser(); self?.oauth.close(); call.resolve() } }
    @objc public func openExternal(_ call: CAPPluginCall) { DispatchQueue.main.async { [weak self] in
        guard let raw = call.getString("url"), let url = URL(string: raw), url.scheme == "https", let host = url.host, ["auth.openai.com", "chatgpt.com", "accounts.google.com"].contains(host) else { call.reject("Unsupported authorization URL"); return }
        if host == "auth.openai.com" && url.path == "/api/accounts/authorize" {
            guard let self, self.bridge?.viewController?.view.window != nil else { call.reject("Authorization view unavailable"); return }
            self.closeAuthBrowser()
            let attempt = UUID(); self.authAttempt = attempt
            let finished: ASWebAuthenticationSession.CompletionHandler = { [weak self] _, _ in
                DispatchQueue.main.async {
                    guard let self, self.authAttempt == attempt else { return }
                    self.authSession = nil; self.authAttempt = nil
                    // The loopback listener, not a custom-scheme URL, validates
                    // and receives the authorization code.
                    if !self.oauth.completed { self.oauth.close() }
                }
            }
            let session: ASWebAuthenticationSession
            if #available(iOS 17.4, *) { session = ASWebAuthenticationSession(url: url, callback: .customScheme("guanlan-mobile"), completionHandler: finished) }
            else { session = ASWebAuthenticationSession(url: url, callbackURLScheme: "guanlan-mobile", completionHandler: finished) }
            session.presentationContextProvider = self
            self.authSession = session
            self.oauth.onReceived = { [weak self] in self?.closeAuthBrowser() }
            guard session.start() else { self.closeAuthBrowser(); self.oauth.close(); call.reject("Could not start official authentication session"); return }
            call.resolve(); return
        }
        UIApplication.shared.open(url) { opened in if opened { call.resolve() } else { call.reject("Could not open official browser") } }
    } }
    private var loginView: TVLoginController?
    private var loginID = ""
    private var loginResult: [String: Any] = ["state": "cancelled"]
    @objc public func tvOpen(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let id = call.getString("id"), UUID(uuidString: id) != nil, let host = self.bridge?.viewController else { call.reject("Invalid login request"); return }
            guard self.loginView == nil else { call.reject("Login window already open"); return }
            let login = TVLoginController(id: id, language: call.getString("language") ?? "en"); self.loginView = login; self.loginID = id; self.loginResult = ["state": "open"]
            login.completion = { [weak self] state, cookie in
                guard let self, self.loginID == id else { return }
                self.loginResult = ["state": state, "cookie": cookie]; self.loginView = nil
            }
            let nav = UINavigationController(rootViewController: login); nav.modalPresentationStyle = .fullScreen
            host.present(nav, animated: true) { call.resolve(["state": "open"]) }
        }
    }
    @objc public func tvState(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self, call.getString("id") == self.loginID else { call.reject("Login request expired"); return }
            call.resolve(self.loginResult)
            if self.loginResult["state"] as? String != "open" { self.loginResult = ["state": "cancelled"] }
        }
    }
    @objc public func tvClose(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { call.resolve(); return }
            if call.getString("id") == self.loginID, let login = self.loginView {
                login.close { [weak self] in self?.loginView = nil; self?.loginResult = ["state": "cancelled"]; self?.loginID = ""; call.resolve() }
            } else {
                if call.getString("id") == self.loginID { self.loginResult = ["state": "cancelled"]; self.loginID = "" }
                call.resolve()
            }
        }
    }
    private var requests = [String: BoundedHTTP]()
    var foldable = false
    var hingeOpen = false
    private var lastProfile = ""
    private func profile() -> [String: Any] {
        let size = bridge?.viewController?.view.bounds.size ?? .zero
        let tablet = UIDevice.current.userInterfaceIdiom == .pad
        // UIKit reports edge insets. A floating Duo status capsule is not a
        // full-height obstruction and must not shrink the entire workspace.
        let safe = bridge?.viewController?.view.safeAreaInsets ?? .zero
        return ["platform": "ios", "width": size.width, "height": size.height,
                "tablet": tablet, "phone": !tablet && !(foldable && hingeOpen),
                "foldable": foldable, "expanded": foldable && hingeOpen,
                "safeArea": ["top":safe.top,"right":safe.right,"bottom":safe.bottom,"left":safe.left]]
    }
    @objc public func request(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { call.reject("View closed"); return }
            let id = call.getString("requestId") ?? UUID().uuidString
            guard id.count <= 128, self.requests[id] == nil, self.requests.count < 36 else { call.reject("Too many requests or duplicate requestId"); return }
            let request = BoundedHTTP(call: call) { [weak self] in DispatchQueue.main.async { self?.requests.removeValue(forKey: id) } }
            self.requests[id] = request
            request.start()
        }
    }
    @objc public func cancelRequest(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            self?.requests[call.getString("requestId") ?? ""]?.cancel()
            call.resolve()
        }
    }
    deinit { requests.values.forEach { $0.cancel() } }
    @objc public func getProfile(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { call.reject("Device view unavailable"); return }
            call.resolve(self.profile())
        }
    }
    func emitProfile() {
        let value = profile()
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: .sortedKeys),
              let key = String(data: data, encoding: .utf8), key != lastProfile else { return }
        lastProfile = key
        notifyListeners("profileChanged", data: value)
    }
}

/// Per-request delegate rejects redirects and bounds memory while bytes arrive.
private final class BoundedHTTP: NSObject, URLSessionDataDelegate, URLSessionTaskDelegate {
    private let call: CAPPluginCall
    private let limit: Int
    private var bytes = Data()
    private var response: HTTPURLResponse?
    private var session: URLSession?
    private var failure: String?
    private var task: URLSessionDataTask?
    private let onFinish: () -> Void
    init(call: CAPPluginCall, onFinish: @escaping () -> Void) {
        self.onFinish = onFinish
        self.call = call
        self.limit = min(64 * 1024 * 1024, max(1, call.getInt("maxBytes") ?? 64 * 1024 * 1024))
    }
    private func permitted(_ url: URL) -> Bool {
        guard let host = url.host?.lowercased(), url.user == nil, url.password == nil else { return false }
        if url.scheme == "https" { return true }
        guard url.scheme == "http" else { return false }
        if host == "localhost" || host.hasSuffix(".localhost") || host.hasSuffix(".local") || host == "[::1]" || host == "::1" { return true }
        let patterns = [#"^127\.\d+\.\d+\.\d+$"#, #"^10\.\d+\.\d+\.\d+$"#, #"^192\.168\.\d+\.\d+$"#, #"^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$"#, #"^\[?f[cd][0-9a-f:]+\]?$"#]
        return patterns.contains { host.range(of: $0, options: .regularExpression) != nil }
    }
    func start() {
        guard let value = call.getString("url"), let url = URL(string: value), permitted(url) else {
            call.reject("HTTP is allowed only for local/private servers; use HTTPS"); onFinish(); return
        }
        var request = URLRequest(url: url)
        request.httpMethod = (call.getString("method") ?? "GET").uppercased()
        for (name, value) in call.getObject("headers") ?? [:] {
            if let text = value as? String { request.setValue(text, forHTTPHeaderField: name) }
        }
        if let text = call.getString("data") {
            request.httpBody = Data(text.utf8)
            guard request.httpBody!.count <= limit else { call.reject("Request body exceeds maximum size"); onFinish(); return }
        }
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieAcceptPolicy = .never
        config.httpShouldSetCookies = false
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = Double(min(900000, max(1000, call.getInt("readTimeout") ?? 30000))) / 1000
        config.timeoutIntervalForResource = config.timeoutIntervalForRequest
        session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        task = session?.dataTask(with: request)
        task?.resume()
    }
    func cancel() { task?.cancel() }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        self.response = response as? HTTPURLResponse
        if response.expectedContentLength > limit { failure = "Response exceeds maximum size"; completionHandler(.cancel) }
        else { completionHandler(.allow) }
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard bytes.count + data.count <= limit else { failure = "Response exceeds maximum size"; dataTask.cancel(); return }
        bytes.append(data)
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        defer { session.finishTasksAndInvalidate(); self.session = nil; self.task = nil; onFinish() }
        if let message = failure ?? error?.localizedDescription { call.reject(message); return }
        guard let response, let text = String(data: bytes, encoding: .utf8) else { call.reject("Invalid text response"); return }
        var headers = [String: String]()
        for (name, value) in response.allHeaderFields { headers[String(describing: name).lowercased()] = String(describing: value) }
        call.resolve(["status": response.statusCode, "headers": headers, "data": text, "url": response.url?.absoluteString ?? ""])
    }
}

// No Capacitor bridge is exposed to the official login page.
private final class TVLoginController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    let loginID: String
    let language: String
    var completion: ((String, String) -> Void)?
    private var browser: WKWebView?
    private var deadline: DispatchWorkItem?
    private var ended = false
    private var dismissed = false
    private var closing = [() -> Void]()
    init(id: String, language: String) { loginID = id; self.language = language; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { fatalError("init(coder:) unsupported") }
    override func viewDidLoad() {
        super.viewDidLoad(); view.backgroundColor = .systemBackground
        title = language.hasPrefix("zh") ? "TradingView 官方登录" : "TradingView sign-in"
        navigationItem.leftBarButtonItem = UIBarButtonItem(title: language.hasPrefix("zh") ? "取消" : "Cancel", style: .plain, target: self, action: #selector(cancelLogin))
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: language.hasPrefix("zh") ? "完成" : "Done", style: .done, target: self, action: #selector(finishLogin))
        let config = WKWebViewConfiguration(); config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: config); browser = web
        web.navigationDelegate = self; web.uiDelegate = self; web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        NSLayoutConstraint.activate([web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor), web.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor), web.leadingAnchor.constraint(equalTo: view.leadingAnchor), web.trailingAnchor.constraint(equalTo: view.trailingAnchor)])
        web.load(URLRequest(url: URL(string: "https://www.tradingview.com/accounts/signin/")!))
        let task = DispatchWorkItem { [weak self] in self?.cancelLogin() }; deadline = task
        DispatchQueue.main.asyncAfter(deadline: .now() + 300, execute: task)
    }
    private func allowed(_ url: URL?) -> Bool {
        guard let url, url.scheme == "https", let host = url.host else { return false }
        return host == "tradingview.com" || host.hasSuffix(".tradingview.com")
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // Main-frame navigation stays on the official service; challenge frames use HTTPS.
        let main = navigationAction.targetFrame?.isMainFrame ?? true
        decisionHandler((main ? allowed(navigationAction.request.url) : navigationAction.request.url?.scheme == "https") ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if allowed(navigationAction.request.url) { webView.load(navigationAction.request) }; return nil
    }
    @objc func cancelLogin() { finish("cancelled", "") }
    func close(after: @escaping () -> Void) {
        if dismissed { after(); return }
        closing.append(after); cancelLogin()
    }
    @objc private func finishLogin() {
        guard !ended, let browser else { return }
        browser.configuration.websiteDataStore.httpCookieStore.getAllCookies { [weak self] cookies in
            guard let self, !self.ended else { return }
            let names = Set(["sessionid", "sessionid_sign", "device_t", "csrftoken"])
            let cookie = cookies.filter { names.contains($0.name) && ["tradingview.com", ".tradingview.com", "www.tradingview.com", ".www.tradingview.com"].contains($0.domain) && ($0.expiresDate == nil || $0.expiresDate! > Date()) }.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
            self.finish("complete", cookie)
        }
    }
    private func finish(_ state: String, _ cookie: String) {
        guard !ended else { return }; ended = true; deadline?.cancel(); deadline = nil
        browser?.stopLoading(); browser?.navigationDelegate = nil; browser?.uiDelegate = nil; browser?.removeFromSuperview(); browser = nil
        dismiss(animated: true) {
            self.dismissed = true
            self.completion?(state, cookie); self.completion = nil
            let callbacks = self.closing; self.closing.removeAll(); callbacks.forEach { $0() }
        }
    }
    deinit { deadline?.cancel() }
}

private final class OAuthCallback {
    var onReceived: (() -> Void)?
    var completed: Bool { !result.isEmpty }
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "com.guanlan.oauth.callback")
    private var expected = "", result = "", redirect = ""
    private var deadline: DispatchWorkItem?
    private var connections = [NWConnection]()
    func start(state: String, completion: @escaping (Result<String, Error>) -> Void) {
        close()
        guard state.range(of: #"^[A-Za-z0-9_-]{32,128}$"#, options: .regularExpression) != nil else { completion(.failure(NSError(domain: "OAuth", code: 1))); return }
        do {
            let params = NWParameters.tcp; params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
            let server = try NWListener(using: params); listener = server; expected = state
            var replied = false
            server.stateUpdateHandler = { [weak self, weak server] status in
                DispatchQueue.main.async {
                    guard let self, self.listener === server else { return }
                    if case .ready = status, let port = server?.port, !replied { replied = true; self.redirect = "http://127.0.0.1:\(port.rawValue)/auth/callback"; completion(.success(self.redirect)) }
                    if case .failed(let error) = status, !replied { replied = true; completion(.failure(error)); self.close() }
                }
            }
            server.newConnectionHandler = { [weak self, weak server] connection in
                DispatchQueue.main.async {
                    guard let self, self.listener === server, self.connections.count < 4 else { connection.cancel(); return }
                    self.connections.append(connection); connection.start(queue: self.queue)
                    let timeout = DispatchWorkItem { connection.cancel() }; self.queue.asyncAfter(deadline: .now() + 5, execute: timeout)
                    self.receive(connection, bytes: Data(), timeout: timeout)
                }
            }
            server.start(queue: queue)
            let task = DispatchWorkItem { [weak self] in self?.close() }; deadline = task; DispatchQueue.main.asyncAfter(deadline: .now() + 600, execute: task)
        } catch { completion(.failure(error)) }
    }
    private func receive(_ connection: NWConnection, bytes: Data, timeout: DispatchWorkItem) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16384 - bytes.count) { [weak self] data, _, complete, error in
            DispatchQueue.main.async {
                guard let self else { connection.cancel(); return }
                let buffer = bytes + (data ?? Data())
                if error != nil || buffer.count >= 16384 { self.release(connection, timeout); return }
                guard let line = String(data: buffer, encoding: .utf8)?.components(separatedBy: "\r\n").first, buffer.range(of: Data("\r\n\r\n".utf8)) != nil else {
                    if complete { self.release(connection, timeout) } else { self.receive(connection, bytes: buffer, timeout: timeout) }; return
                }
                let parts = line.split(separator: " "); let target = parts.count >= 2 && parts[0] == "GET" ? String(parts[1]) : ""
                let url = URLComponents(string: "http://127.0.0.1" + target)
                let states = url?.queryItems?.filter { $0.name == "state" } ?? []
                let valid = url?.path == "/auth/callback" && states.count == 1 && states.first?.value == self.expected
                let html = valid ? "<!doctype html><meta name='viewport' content='width=device-width'><p>Authorization received. Return to Guanlan.</p><a href='guanlan-mobile://oauth-complete'>Return to Guanlan</a>" : "Invalid callback"
                let response = "HTTP/1.1 \(valid ? "200 OK" : "400 Bad Request")\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: \(html.utf8.count)\r\nConnection: close\r\n\r\n\(html)"
                if valid, let query = url?.percentEncodedQuery { self.result = self.redirect + "?" + query; self.listener?.cancel() }
                connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in DispatchQueue.main.async { self.release(connection, timeout); if valid { self.onReceived?() } } })
            }
        }
    }
    private func release(_ connection: NWConnection, _ timeout: DispatchWorkItem) { timeout.cancel(); connection.cancel(); connections.removeAll { $0 === connection } }
    func status(state: String) -> [String: Any] { guard state == expected else { return ["state": "expired"] }; return ["state": result.isEmpty ? (listener == nil ? "expired" : "waiting") : "complete", "callback": result] }
    func close() { deadline?.cancel(); deadline=nil; listener?.cancel(); listener=nil; connections.forEach { $0.cancel() }; connections=[]; result=""; expected="" }
    deinit { listener?.cancel(); deadline?.cancel(); connections.forEach { $0.cancel() } }
}
