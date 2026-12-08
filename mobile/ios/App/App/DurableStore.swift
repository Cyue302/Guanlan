import Foundation
import SQLite3
import Capacitor

// Values are encrypted by the shared account layer before crossing this bridge.
final class DurableStore {
    private let queue = DispatchQueue(label: "guanlan.durable-store")
    private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
    private enum Failure: Error { case storage }
    func perform(_ call: CAPPluginCall) {
        queue.async { [self] in
            var db: OpaquePointer?
            do {
                guard let name=call.getString("database"),name.range(of: "^[a-zA-Z0-9_.-]{1,180}$",options: .regularExpression) != nil else { throw Failure.storage }
                let folder=try FileManager.default.url(for: .applicationSupportDirectory,in: .userDomainMask,appropriateFor: nil,create: true)
                guard sqlite3_open(folder.appendingPathComponent("guanlan-vault.sqlite").path,&db)==SQLITE_OK, let database=db else { throw Failure.storage }
                defer { sqlite3_close(database); db=nil }
                sqlite3_busy_timeout(database,5000)
                func execute(_ sql: String,_ values: [String]=[]) throws -> [[String:String]] {
                    var statement: OpaquePointer?
                    guard sqlite3_prepare_v2(database,sql,-1,&statement,nil)==SQLITE_OK,let stmt=statement else { throw Failure.storage }
                    defer { sqlite3_finalize(stmt) }
                    for (i,value) in values.enumerated() { guard sqlite3_bind_text(stmt,Int32(i+1),value,-1,transient)==SQLITE_OK else { throw Failure.storage } }
                    var rows=[[String:String]]()
                    while true {
                        let status=sqlite3_step(stmt)
                        if status==SQLITE_DONE { return rows }
                        guard status==SQLITE_ROW else { throw Failure.storage }
                        if sqlite3_column_count(stmt)==2,let k=sqlite3_column_text(stmt,0),let v=sqlite3_column_text(stmt,1) { rows.append(["key":String(cString:k),"value":String(cString:v)]) }
                    }
                }
                _ = try execute("PRAGMA synchronous=FULL")
                _ = try execute("CREATE TABLE IF NOT EXISTS records (db TEXT NOT NULL, store TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY(db,store,k))")
                if call.getString("operation")=="write" {
                    guard let changes=call.getArray("changes",JSObject.self),changes.count<=50000 else { throw Failure.storage }
                    _ = try execute("BEGIN IMMEDIATE")
                    do {
                        for row in changes {
                            guard let store=row["store"] as? String else { throw Failure.storage }
                            if row["clear"] as? Bool==true { _ = try execute("DELETE FROM records WHERE db=? AND store=?",[name,store]) }
                            else {
                                guard let key=row["key"] as? String else { throw Failure.storage }
                                if row["remove"] as? Bool==true { _ = try execute("DELETE FROM records WHERE db=? AND store=? AND k=?",[name,store,key]) }
                                else { guard let value=row["value"] as? String,value.utf8.count<=64000000 else { throw Failure.storage };_ = try execute("INSERT OR REPLACE INTO records(db,store,k,v) VALUES(?,?,?,?)",[name,store,key,value]) }
                            }
                        }
                        _ = try execute("COMMIT")
                    } catch { _ = try? execute("ROLLBACK");throw error }
                    call.resolve()
                } else if call.getString("operation")=="read" {
                    let store=call.getString("store") ?? "",key=call.getString("key")
                    let rows=try execute("SELECT k,v FROM records WHERE db=? AND store=?"+(key == nil ? "" : " AND k=?"),key.map{[name,store,$0]} ?? [name,store])
                    call.resolve(["rows":rows])
                } else { throw Failure.storage }
            } catch { if let database=db { sqlite3_close(database) };call.reject("本机加密资料存储失败，原有记录未覆盖") }
        }
    }
}
