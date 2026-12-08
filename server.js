'use strict';

require('dotenv').config({ quiet: true });
const express = require('express');
const path = require('node:path');
const { PORT, BODY_LIMIT, SHUTDOWN_TIMEOUT_MS } = require('./src/config');
const { createRateLimiter, securityHeaders, apiMethodGuard, errorHandler, apiCachePolicy, setStaticCacheHeaders, log } = require('./src/middleware/security');
const { createApiRouter } = require('./src/routes');
const { validateEvaluateRequest, validateAnalyzeRequest } = require('./src/validation');

/** Construct an isolated Express app with the existing optional rate limit behavior. @param {object} [options] App configuration. @returns {import('express').Express} Configured app. */
function createApp(options = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeaders);
  app.use(apiCachePolicy);
  const enabled = options.rateLimit?.enabled ?? process.env.NODE_ENV !== 'test';
  const rateLimiter = enabled ? createRateLimiter(options.rateLimit) : null;
  if (rateLimiter) app.use('/api', rateLimiter);
  app.use(express.json({ limit: BODY_LIMIT }));
  app.use('/api', createApiRouter());
  app.use('/api', apiMethodGuard);
  app.use(express.static(path.join(__dirname, 'public'), {
    dotfiles: 'ignore', etag: true, fallthrough: true, setHeaders: setStaticCacheHeaders
  }));
  app.use(errorHandler);
  app.locals.rateLimiter = rateLimiter;
  return app;
}

const app = createApp();

/** Start the default Express app and apply HTTP timeout policy. @param {number} [port=PORT] TCP port. @returns {import('node:http').Server} Listening server. */
function startServer(port = PORT) {
  const selectedPort = Number(port);
  if (!Number.isInteger(selectedPort) || selectedPort < 0 || selectedPort > 65_535) throw new RangeError('port must be an integer between 0 and 65535.');
  const server = app.listen(selectedPort, () => log('info', `API listening on port ${selectedPort}.`));
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 30_000;
  server.once('close', () => app.locals.rateLimiter?.stop());
  return server;
}

/** Close the listening server once when a termination signal arrives. @param {import('node:http').Server} server Listening server. @returns {void} Nothing. */
function installShutdownHandlers(server) {
  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    log('info', `Received ${signal}; closing server.`);
    const forcedExit = setTimeout(() => process.exit(0), SHUTDOWN_TIMEOUT_MS);
    forcedExit.unref?.();
    server.close(() => { clearTimeout(forcedExit); process.exit(0); });
    server.closeIdleConnections?.();
  }
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

if (require.main === module) installShutdownHandlers(startServer(PORT));

module.exports = { app, createApp, startServer, createRateLimiter, securityHeaders, validateEvaluateRequest, validateAnalyzeRequest };
