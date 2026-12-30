// Country-level market hint only. No IP address, precise location or personal
// information is collected by this handler. Never cache across visitors.
module.exports = (request, response) => {
    response.setHeader('Cache-Control', 'private, no-store, max-age=0');
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Vary', 'X-Vercel-IP-Country');
    if (request.method !== 'GET') {
        response.setHeader('Allow', 'GET');
        response.statusCode = 405;
        return response.end(JSON.stringify({country:null}));
    }
    const country = request.headers['x-vercel-ip-country'];
    response.statusCode = 200;
    return response.end(JSON.stringify({country:country === 'CA' || country === 'US' ? country : null}));
};
