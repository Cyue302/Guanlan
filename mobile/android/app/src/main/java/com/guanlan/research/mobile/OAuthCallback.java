package com.guanlan.research.mobile;
import com.getcapacitor.JSObject;
import java.net.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;

/** Device-only callback listener. Never binds a LAN interface or writes OAuth codes to disk. */
final class OAuthCallback {
    private ServerSocket listener;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private String state = "", callback = "";
    synchronized JSObject start(String expected) throws Exception {
        close(); if (!expected.matches("[A-Za-z0-9_-]{32,128}")) throw new IllegalArgumentException("Invalid OAuth state");
        ServerSocket server = new ServerSocket(); server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0)); server.setSoTimeout(600000);
        listener = server; state = expected; callback = "";
        String redirect = "http://127.0.0.1:" + server.getLocalPort() + "/auth/callback";
        worker.execute(() -> {
            try {
                long end = System.currentTimeMillis() + 600000;
                while (!server.isClosed() && System.currentTimeMillis() < end) {
                    try (Socket socket = server.accept()) {
                        socket.setSoTimeout(3000); InputStream in = socket.getInputStream(); ByteArrayOutputStream raw = new ByteArrayOutputStream(); int b, tail = 0; boolean completeHeaders = false;
                        while (raw.size() < 16384 && (b = in.read()) != -1) { raw.write(b); tail = (tail << 8) | b; if (tail == 0x0d0a0d0a) { completeHeaders = true; break; } }
                        String first = raw.toString(StandardCharsets.US_ASCII).split("\r\n", 2)[0]; String[] parts = first.split(" ");
                        String target = parts.length >= 2 && parts[0].equals("GET") ? parts[1] : "";
                        android.net.Uri uri = android.net.Uri.parse("http://127.0.0.1" + target);
                        boolean valid = completeHeaders && "/auth/callback".equals(uri.getPath()) && expected.equals(uri.getQueryParameter("state")) && uri.getQueryParameters("state").size() == 1;
                        String html = valid ? "<!doctype html><meta name='viewport' content='width=device-width'><p>Authorization received. Return to Guanlan.</p><a href='guanlan-mobile://oauth-complete'>Return to Guanlan</a>" : "Invalid callback";
                        byte[] body = html.getBytes(StandardCharsets.UTF_8);
                        socket.getOutputStream().write(((valid?"HTTP/1.1 200 OK":"HTTP/1.1 400 Bad Request")+"\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: "+body.length+"\r\n\r\n").getBytes(StandardCharsets.US_ASCII)); socket.getOutputStream().write(body); socket.getOutputStream().flush();
                        if (valid) { synchronized (this) { if (listener == server) callback = redirect + target.substring(target.indexOf('?')); } break; }
                    } catch (SocketTimeoutException ignored) { }
                }
            } catch (IOException ignored) { } finally { try { server.close(); } catch (IOException ignored) { } }
        });
        JSObject value = new JSObject(); value.put("redirectUri", redirect); return value;
    }
    synchronized JSObject status(String expected) {
        if (!state.equals(expected)) throw new IllegalArgumentException("OAuth attempt expired");
        JSObject value = new JSObject(); value.put("state", !callback.isEmpty()?"complete":listener==null||listener.isClosed()?"expired":"waiting"); value.put("callback", callback); return value;
    }
    synchronized void close() { if (listener != null) try { listener.close(); } catch (IOException ignored) { } listener=null; state=""; callback=""; }
    void destroy() { close(); worker.shutdownNow(); }
}
