import { Router } from 'express';
import { downloadLimiter, otpLimiter } from '../../middleware/rateLimit';
import { shareController } from './share.controller';

export const shareRouter = Router();

// Signed download MUST be matched before /:token wildcard
shareRouter.get('/download/:signedToken', downloadLimiter, shareController.download);

shareRouter.get('/:token/status', shareController.status);
shareRouter.post('/:token/verify-email', otpLimiter, shareController.verifyEmail);
shareRouter.post('/:token/verify-otp', otpLimiter, shareController.verifyOtp);
shareRouter.post('/:token/resend-otp', otpLimiter, shareController.resendOtp);
