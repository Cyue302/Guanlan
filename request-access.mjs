// Account API requests reach workers only through the authenticated loopback proxy.
export function isWorkspaceOrigin(req){return req.headers['sec-fetch-site']!=='cross-site'&&(!req.headers.origin||req.headers.origin===`http://${req.headers.host}`);}
