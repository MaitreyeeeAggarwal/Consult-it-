// ConsultIt API Server — reloaded to pick up new .env
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import reportRoutes from './routes/reportRoutes.js';

// Load environment variables — override:true ensures new .env values are always picked up on reload
dotenv.config({ override: true });

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// Routes
app.use('/api', reportRoutes);

// Basic health check route
app.get('/', (req, res) => {
  res.json({ message: 'ConsultIt API is running!' });
});

// Global error handler — always return JSON, never empty body
app.use((err, req, res, next) => {
  const errLog = `[${new Date().toISOString()}] 500 Error: ${err.message}\n${err.stack}\n---\n`;
  console.error(errLog);
  res.status(err.status || 500).json({ 
    error: err.message || 'Internal server error',
    details: process.env.NODE_ENV !== 'production' ? err.stack : undefined
  });
});

process.on('unhandledRejection', (reason) => {
  console.error('[Server] Unhandled Rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[Server] Uncaught Exception:', err);
});

app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
