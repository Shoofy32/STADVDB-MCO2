import config from 'config.js';
import express from 'express';
import pool from 'db/pools.js';

const app = express();

const port = config.PORT;
app.listen(port, () => console.log("Server running on port:${port}"));