import dotenv from 'dotenv';
dotenv.config();

const config = {
  NODE_ID: process.env.NODE_ID,
  PORT: process.env.PORT,
  HOST: process.env.HOST || '0.0.0.0',
  ENABLE_FAILURE_SIMULATION: process.env.ENABLE_FAILURE_SIMULATION === 'true',
  DEMO_TOKEN: process.env.DEMO_TOKEN,
  NODE0_HOST: process.env.NODE0_HOST,
  NODE1_HOST: process.env.NODE1_HOST,
  NODE2_HOST: process.env.NODE2_HOST,
  DB_USER: process.env.DB_USER,
  DB_PASSWORD: process.env.DB_PASSWORD,
  DB_NAME: process.env.DB_NAME,
  NODE0_PORT: Number(process.env.NODE0_PORT || process.env.DB_PORT || 61165),
  NODE1_PORT: Number(process.env.NODE1_PORT || process.env.DB_PORT || 61166),
  NODE2_PORT: Number(process.env.NODE2_PORT || process.env.DB_PORT || 61167),
};

export default config;
