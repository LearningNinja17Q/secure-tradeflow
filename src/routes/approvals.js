// Approval endpoints hit from the links in the notification email.
//
//   GET|POST /approvals/:id/approve?token=...
//   GET|POST /approvals/:id/reject?token=...
//
// GET is supported so the links work directly from an email client; the signed,
// single-purpose, expiring token is what authorizes the action.

import { Router } from 'express';

export function approvalsRouter(engine) {
  const router = Router();

  async function handle(action, req, res, next) {
    const { id } = req.params;
    const token = req.query.token || req.body?.token;
    try {
      const result = action === 'approve'
        ? await engine.approve(id, token)
        : await engine.reject(id, token);
      return res.status(200).json(result);
    } catch (err) {
      return next(err);
    }
  }

  router.all('/:id/approve', (req, res, next) => handle('approve', req, res, next));
  router.all('/:id/reject', (req, res, next) => handle('reject', req, res, next));

  return router;
}

export default approvalsRouter;
