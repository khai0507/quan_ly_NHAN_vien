import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';

import { AppError } from './errors';
import { createAdminRouter } from './routes/admin';
import { createAuthDashboardRouter } from './routes/authDashboard';
import { createDirectoryRouter } from './routes/directory';
import { createOperationsRouter } from './routes/operations';
import { AppStore } from './types';

export function createApp(store: AppStore, jwtSecret: string) {
  const app = express();

  app.use(cors());
  app.use(express.json());

  app.use('/api', createAuthDashboardRouter(store, jwtSecret));
  app.use('/api', createDirectoryRouter(store, jwtSecret));
  app.use('/api', createOperationsRouter(store, jwtSecret));
  app.use('/api', createAdminRouter(store, jwtSecret));

  app.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof AppError) {
      res.status(error.status).json({
        message: error.message,
        details: error.details ?? null
      });
      return;
    }

    console.error(error);
    res.status(500).json({ message: 'Unexpected server error.' });
  });

  return app;
}
