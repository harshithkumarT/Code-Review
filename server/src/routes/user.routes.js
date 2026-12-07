import { Router } from 'express';
import { updateProfile, updateAvatar, deleteAccount } from '../controllers/user.controller.js';
import { changePassword } from '../controllers/auth.controller.js';
import { authenticateUser } from '../middleware/auth.middleware.js';
import { upload } from '../middleware/upload.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { changePasswordSchema } from '../validation/auth.schemas.js';

const router = Router();

router.use(authenticateUser);

router.put('/profile', updateProfile);
router.post('/avatar', upload.single('avatar'), updateAvatar);
router.put('/change-password', validate({ body: changePasswordSchema }), changePassword);
router.delete('/account', deleteAccount);

export default router;
