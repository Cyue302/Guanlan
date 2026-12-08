package com.guanlan.research.mobile;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Locale;

final class BoundedHttp implements AutoCloseable {
    private final java.util.concurrent.ThreadPoolExecutor workers = new java.util.concurrent.ThreadPoolExecutor(4, 4, 0, java.util.concurrent.TimeUnit.SECONDS, new java.util.concurrent.ArrayBlockingQueue<>(32));
    private final java.util.concurrent.ScheduledThreadPoolExecutor timer = new java.util.concurrent.ScheduledThreadPoolExecutor(1);
    BoundedHttp() { timer.setRemoveOnCancelPolicy(true); }
    private final java.util.concurrent.ConcurrentHashMap<String, Job> jobs = new java.util.concurrent.ConcurrentHashMap<>();
    void submit(PluginCall call) {
        String id = call.getString("requestId", java.util.UUID.randomUUID().toString());
        Job job = new Job(id, call);
        if (id.length() > 128 || jobs.putIfAbsent(id, job) != null) { call.reject("Invalid or duplicate requestId"); return; }
        try {
            job.deadline = timer.schedule(() -> job.cancel("Request timed out"), Math.min(900000, Math.max(1000, call.getInt("readTimeout", 45000))), java.util.concurrent.TimeUnit.MILLISECONDS);
            if (job.done.get()) job.deadline.cancel(false); else workers.execute(job);
        } catch (java.util.concurrent.RejectedExecutionException error) { job.cancel("Too many pending requests"); }
    }
    void cancel(String id) { Job job = jobs.get(id); if (job != null) job.cancel("Request cancelled"); }
    @Override public void close() { jobs.values().forEach(job -> job.cancel("View closed")); workers.shutdownNow(); timer.shutdownNow(); }
    private final class Job implements Runnable {
        final String id; final PluginCall call;
        final java.util.concurrent.atomic.AtomicBoolean done = new java.util.concurrent.atomic.AtomicBoolean();
        volatile HttpURLConnection connection;
        volatile java.util.concurrent.ScheduledFuture<?> deadline;
        Job(String id, PluginCall call) { this.id = id; this.call = call; }
        boolean finish() {
            if (!done.compareAndSet(false, true)) return false;
            jobs.remove(id, this);
            if (deadline != null) deadline.cancel(false);
            return true;
        }
        void cancel(String reason) {
            if (!finish()) return;
            workers.remove(this);
            HttpURLConnection active = connection;
            if (active != null) active.disconnect();
            call.reject(reason);
        }
        @Override public void run() { if (!done.get()) request(this); }
    }
    static boolean permitted(URI uri) {
        String host = uri.getHost();
        if (host == null || uri.getRawUserInfo() != null) return false;
        if ("https".equals(uri.getScheme())) return true;
        if (!"http".equals(uri.getScheme())) return false;
        host = host.toLowerCase(Locale.ROOT);
        return host.equals("localhost") || host.endsWith(".localhost") || host.endsWith(".local") ||
            host.equals("[::1]") || host.matches("\\[f[cd][0-9a-f:]+\\]") ||
            host.matches("127\\.\\d+\\.\\d+\\.\\d+") || host.matches("10\\.\\d+\\.\\d+\\.\\d+") ||
            host.matches("192\\.168\\.\\d+\\.\\d+") || host.matches("172\\.(1[6-9]|2\\d|3[01])\\.\\d+\\.\\d+");
    }
    private void request(Job job) {
        PluginCall call = job.call;
        HttpURLConnection connection = null;
        try {
            URI uri = new URI(call.getString("url", ""));
            if (!permitted(uri)) throw new IllegalArgumentException("HTTP is allowed only for local/private servers; use HTTPS");
            int limit = Math.min(64 * 1024 * 1024, Math.max(1, call.getInt("maxBytes", 64 * 1024 * 1024)));
            connection = (HttpURLConnection) uri.toURL().openConnection();
            job.connection = connection;
            if (job.done.get()) return;
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(Math.min(60000, Math.max(1000, call.getInt("connectTimeout", 15000))));
            connection.setReadTimeout(Math.min(900000, Math.max(1000, call.getInt("readTimeout", 30000))));
            connection.setRequestMethod(call.getString("method", "GET").toUpperCase(Locale.ROOT));
            JSObject headers = call.getObject("headers", new JSObject());
            Iterator<String> names = headers.keys();
            while (names.hasNext()) { String name = names.next(); connection.setRequestProperty(name, headers.getString(name)); }
            String body = call.getString("data");
            if (body != null) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                if (bytes.length > limit) throw new IllegalArgumentException("Request body exceeds maximum size");
                connection.setDoOutput(true); connection.setFixedLengthStreamingMode(bytes.length);
                try (var output = connection.getOutputStream()) { output.write(bytes); }
            }
            int status = connection.getResponseCode();
            if (connection.getContentLengthLong() > limit) throw new IllegalArgumentException("Response exceeds maximum size");
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            InputStream input = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            if (input != null) try (input) {
                byte[] chunk = new byte[16384]; int size;
                while ((size = input.read(chunk)) != -1) {
                    if (data.size() + size > limit) throw new IllegalArgumentException("Response exceeds maximum size");
                    data.write(chunk, 0, size);
                }
            }
            JSObject responseHeaders = new JSObject();
            connection.getHeaderFields().forEach((name, values) -> { if (name != null) responseHeaders.put(name.toLowerCase(Locale.ROOT), String.join(", ", values)); });
            JSObject response = new JSObject();
            response.put("status", status); response.put("headers", responseHeaders);
            response.put("data", data.toString(StandardCharsets.UTF_8)); response.put("url", uri.toString());
            if (job.finish()) call.resolve(response);
        } catch (Exception error) { if (job.finish()) call.reject(error.getMessage(), error); }
        finally { if (connection != null) connection.disconnect(); }
    }
}
