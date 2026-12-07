import { Router } from 'express';
import { authenticateUser } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import * as c from '../controllers/team.controller.js';
import { teamIdParam, memberParam, createTeamSchema, addMemberSchema, setRoleSchema } from '../validation/team.schemas.js';
import { listReviewsQuerySchema } from '../validation/review.schemas.js';

const router = Router();
router.use(authenticateUser);

router.get('/', c.listTeams);
router.post('/', validate({ body: createTeamSchema }), c.createTeam);
router.get('/:teamId', validate({ params: teamIdParam }), c.getTeam);
router.delete('/:teamId', validate({ params: teamIdParam }), c.deleteTeam);
router.get('/:teamId/reviews', validate({ params: teamIdParam, query: listReviewsQuerySchema }), c.getBoard);
router.post('/:teamId/members', validate({ params: teamIdParam, body: addMemberSchema }), c.addMember);
router.patch('/:teamId/members/:userId', validate({ params: memberParam, body: setRoleSchema }), c.setRole);
router.delete('/:teamId/members/:userId', validate({ params: memberParam }), c.removeMember);

export default router;
