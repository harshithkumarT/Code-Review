import { Router } from 'express';
import {
  createCodeReview,
  createCodeReviewFromFile,
  getReviewById,
  getUserReviews,
  deleteReview,
  getReviewAnalytics,
  retryFailedReview,
  shareReview,
} from '../controllers/review.controller.js';
import { authenticateUser } from '../middleware/auth.middleware.js';
import { codeUpload } from '../middleware/upload.middleware.js';
import { cacheMiddleware } from '../middleware/cache.middleware.js';
import { reviewLimiter } from '../middleware/security.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import {
  createReviewSchema,
  uploadReviewSchema,
  listReviewsQuerySchema,
  idParamSchema,
  shareReviewSchema,
} from '../validation/review.schemas.js';
import { commentSchema, commentParam } from '../validation/team.schemas.js';
import { listComments, addComment, deleteComment } from '../controllers/team.controller.js';

const router = Router();

router.use(authenticateUser);

router.post('/', reviewLimiter, validate({ body: createReviewSchema }), createCodeReview);
router.post(
  '/upload-file',
  reviewLimiter,
  codeUpload.single('codeFile'),
  validate({ body: uploadReviewSchema }),
  createCodeReviewFromFile
);
router.get('/analytics', cacheMiddleware(60), getReviewAnalytics);
router.get('/', validate({ query: listReviewsQuerySchema }), cacheMiddleware(30), getUserReviews);
router.get('/:id', validate({ params: idParamSchema }), getReviewById);
router.post('/:id/retry', reviewLimiter, validate({ params: idParamSchema }), retryFailedReview);
router.put('/:id/team', validate({ params: idParamSchema, body: shareReviewSchema }), shareReview);
router.delete('/:id', validate({ params: idParamSchema }), deleteReview);

// Discussion: anyone who can read the review (owner or team member) can comment.
router.get('/:id/comments', validate({ params: idParamSchema }), listComments);
router.post('/:id/comments', validate({ params: idParamSchema, body: commentSchema }), addComment);
router.delete('/:id/comments/:commentId', validate({ params: commentParam }), deleteComment);

export default router;
