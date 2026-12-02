import express from 'express';
import router from './routes/records.js';
import systemRouter from './routes/system.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { isConnectionError } from './db/connectionErrors.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/records', router);
app.use('/system', systemRouter);

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);

  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON request.' });
  }
  if (error.code === 'INVALID_INPUT') {
    return res.status(400).json({ error: error.message });
  }
  if (error.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ error: 'A record with this ID already exists.' });
  }
  if (error.code === 'REPLICATION_CONFLICT') {
    return res.status(409).json({ error: error.message });
  }
  if (error.message === 'Row does not exist') {
    return res.status(404).json({ error: 'Record not found.' });
  }
  if (error.code === 'WRITE_UNCERTAIN') {
    return res.status(503).json({ error: 'The connection was lost during commit. Check the record and replication log before retrying; the write may already be saved.' });
  }
  if (isConnectionError(error)) {
    return res.status(503).json({ error: 'A required database is unavailable. Please try again later.' });
  }

  console.error(error);
  res.status(500).json({ error: 'An unexpected error occurred.' });
});

export default app;
