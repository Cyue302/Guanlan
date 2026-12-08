// The standalone sync edition uses the same mandatory account gate and encrypted
// per-user runtime as Web/Desktop. There is no unprotected bearer-only back door.
process.env.PORT=process.env.SYNC_PORT||'4174';
await import('./server.mjs');
