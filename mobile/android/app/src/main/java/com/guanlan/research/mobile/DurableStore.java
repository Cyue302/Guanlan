package com.guanlan.research.mobile;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

/** Stores already-encrypted records outside the WebView's disposable databases. */
final class DurableStore {
    private final ExecutorService queue = Executors.newSingleThreadExecutor();
    void submit(Context context, PluginCall call) {
        try { queue.execute(() -> {
            SQLiteDatabase db = null;
            try {
                String name = call.getString("database", ""), op = call.getString("operation", "");
                if (!name.matches("[a-zA-Z0-9_.-]{1,180}")) throw new IllegalArgumentException();
                db = context.openOrCreateDatabase("guanlan-vault.sqlite", 0, null);
                db.execSQL("PRAGMA synchronous=FULL");
                db.execSQL("CREATE TABLE IF NOT EXISTS records (db TEXT NOT NULL, store TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY(db,store,k))");
                if (op.equals("write")) {
                    JSONArray changes = call.getArray("changes");
                    if (changes == null || changes.length() > 50000 || changes.toString().length() > 64000000) throw new IllegalArgumentException();
                    db.beginTransaction();
                    try {
                        for (int i=0;i<changes.length();i++) {
                            JSONObject row=changes.getJSONObject(i); String store=row.getString("store");
                            if(row.optBoolean("clear")) db.delete("records","db=? AND store=?",new String[]{name,store});
                            else if(row.optBoolean("remove")) db.delete("records","db=? AND store=? AND k=?",new String[]{name,store,row.getString("key")});
                            else db.execSQL("INSERT OR REPLACE INTO records(db,store,k,v) VALUES(?,?,?,?)",new Object[]{name,store,row.getString("key"),row.getString("value")});
                        }
                        db.setTransactionSuccessful();
                    } finally { db.endTransaction(); }
                    call.resolve();
                } else if (op.equals("read")) {
                    String store=call.getString("store", ""), key=call.getString("key");
                    JSONArray rows=new JSONArray();
                    try(Cursor c=db.rawQuery("SELECT k,v FROM records WHERE db=? AND store=?"+(key==null?"":" AND k=?"),key==null?new String[]{name,store}:new String[]{name,store,key})) {
                        while(c.moveToNext()) rows.put(new JSONObject().put("key",c.getString(0)).put("value",c.getString(1)));
                    }
                    JSObject result=new JSObject(); result.put("rows",rows); call.resolve(result);
                } else throw new IllegalArgumentException();
            } catch(Exception e) { call.reject("本机加密资料存储失败，原有记录未覆盖"); }
            finally { if(db!=null)db.close(); }
        }); } catch(java.util.concurrent.RejectedExecutionException e) { call.reject("本机存储已关闭"); }
    }
    void close() { queue.shutdown(); }
}
