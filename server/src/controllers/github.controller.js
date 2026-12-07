import { z } from 'zod';
import { connectRepository, handleWebhook } from '../services/github.service.js';
import { GithubRepository } from '../models/github.model.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { ApiError } from '../utils/apiError.js';

export const connectSchema = z.object({
  fullName: z.string().trim().min(3).max(200),
  accessToken: z.string().trim().min(20, 'A GitHub access token is required.').max(255),
  teamId: z.string().uuid().optional(),
});

export const listRepositories = async (req, res) =>
  res.json(new ApiResponse(200, { repositories: await GithubRepository.listForOwner(req.user.id) }, 'Repositories retrieved.'));

export const connect = async (req, res) =>
  res.status(201).json(new ApiResponse(201, await connectRepository(req.user.id, req.valid.body), 'Repository connected. Add the webhook in GitHub using the URL and secret shown.'));

export const disconnect = async (req, res) => {
  if (!(await GithubRepository.deleteOwned(req.valid.params.id, req.user.id))) {
    throw new ApiError(404, 'Repository not found.');
  }
  res.json(new ApiResponse(200, null, 'Repository disconnected.'));
};

/** Mounted with express.raw(): req.body is the exact Buffer GitHub signed. */
export const webhook = async (req, res) => {
  const result = await handleWebhook({
    rawBody: req.body,
    signature: req.get('x-hub-signature-256'),
    event: req.get('x-github-event'),
    deliveryId: req.get('x-github-delivery'),
  });
  // Acknowledge fast: GitHub times out deliveries after 10 seconds.
  res.status(202).json({ success: true, ...result });
};
