import dotenv from 'dotenv';
dotenv.config();

import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import authRoutes from './routes/auth.routes';
import examRoutes from './routes/exam.routes';
import testRoutes from './routes/test.routes';
import mistakeRoutes from './routes/mistake.routes';
import analyticsRoutes from './routes/analytics.routes';
import aiRoutes from './routes/ai.routes';
import adminRoutes from './routes/admin.routes';
import monetizationRoutes from './routes/monetization.routes';
import uptetRoutes from './routes/uptet.routes';
import supertetRoutes from './routes/supertet.routes';
import liveTestRoutes from './routes/live_test.routes';
import sscCglRoutes from './routes/ssc-cgl.routes';
import boardRoutes from './routes/board.routes';
import { prisma } from './prisma';

const app = express();
const PORT = process.env.PORT || 5000;
const configuredOrigins = [
  process.env.PUBLIC_APP_URL,
  process.env.CLIENT_URL,
  ...(process.env.CORS_ORIGINS || '').split(','),
  // The current Vercel production alias is intentionally explicit.  The API
  // accepts credentialed browser requests, so do not broaden this to every
  // *.vercel.app preview deployment.
  'https://all-in-one-one-indol.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
].map((origin) => String(origin || '').trim().replace(/\/$/, '')).filter(Boolean);

// Security & Middlewares
app.use(
  cors({
    origin(origin, callback) {
      // Browser-less clients (Render health checks, mobile apps and server to
      // server calls) do not send Origin. Browser origins are explicit so the
      // credentialed API is not reflected to arbitrary sites.
      if (!origin || configuredOrigins.includes(origin.replace(/\/$/, ''))) return callback(null, true);
      return callback(new Error('CORS origin is not allowed'));
    },
    credentials: true,
  })
);
app.use(
  express.json({
    limit: '10mb',
    verify: (req: any, _res: Response, buf: Buffer) => {
      req.rawBody = buf.toString('utf8');
    },
  })
);
app.use(express.urlencoded({ extended: true }));

// Request logger
app.use((req: Request, _res: Response, next: NextFunction) => {
  const timestamp = new Date().toISOString();
  console.log(`[${timestamp}] ${req.method} ${req.path}`);
  next();
});

// Health check endpoint
app.get('/health', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({
    status: 'healthy',
    service: 'All in One AI Engine',
    timestamp: new Date().toISOString(),
    version: '1.0.0',
    environment: process.env.NODE_ENV || 'development',
    });
  } catch (error) {
    next(error);
  }
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/exams', examRoutes);
app.use('/api/tests', testRoutes);
app.use('/api/mistakes', mistakeRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/monetization', monetizationRoutes);
app.use('/api/uptet', uptetRoutes);
app.use('/api/super-tet', supertetRoutes);
app.use('/api/live-tests', liveTestRoutes);
// Isolated SSC CGL archive APIs. No other exam portal is routed through this module.
app.use('/api/ssc-cgl', sscCglRoutes);
// Dedicated written-practice module. It is intentionally isolated from CBT APIs.
app.use('/api/up-board-class-10', boardRoutes);
app.use('/api/cbse-class-10', boardRoutes);

// 404 Handler
app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

// Global Error Handler
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled server error:', err);
  if (res.headersSent) return;
  const isCors = err?.message === 'CORS origin is not allowed';
  const isDatabase = /prisma|database|connection/i.test(String(err?.message || ''));
  res.status(500).json({
    error: isCors ? 'CORS origin is not allowed' : isDatabase ? 'Database connection is unavailable' : 'Internal Server Error',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined,
  });
});

app.listen(PORT, () => {
  console.log(`🚀 All in One AI Server running at http://localhost:${PORT}`);
  console.log(`📡 Health check accessible at http://localhost:${PORT}/health`);
});
