// Central error handler. Maps tagged domain errors to HTTP status codes and
// makes sure internal details never leak to the client.

import logger from '../utils/logger.js';

const CODE_TO_STATUS = {
  not_found: 404,
  forbidden: 403,
  conflict: 409,
  broker_error: 502,
  validation: 400,
};

// eslint-disable-next-line no-unused-vars -- Express requires 4 args to treat this as an error handler.
export function errorHandler(err, req, res, next) {
  const status = CODE_TO_STATUS[err.code] || 500;
  if (status >= 500) {
    logger.error('Unhandled request error.', { path: req.path, detail: err.message });
  }
  res.status(status).json({
    error: status >= 500 ? 'Internal server error.' : err.message,
  });
}

export default errorHandler;
