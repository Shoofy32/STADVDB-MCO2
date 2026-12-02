import mysql from 'mysql2/promise';
import config from '../config.js';
import { withFailureSimulation } from './nodeState.js';

const pool0 = mysql.createPool({
  host: config.NODE0_HOST,
  user: config.DB_USER,
  password: config.DB_PASSWORD,
  database: config.DB_NAME,
  port: config.NODE0_PORT,
  waitForConnections: true,
  connectionLimit: 10,
  maxIdle: 10,
  idleTimeout: 60000,
  queueLimit: 15,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0,
  connectTimeout: 1000,
});

const pool1 = mysql.createPool({
  host: config.NODE1_HOST,
  user: config.DB_USER,
  password: config.DB_PASSWORD,
  database: config.DB_NAME,
  port: config.NODE1_PORT,
  waitForConnections: true,
  connectionLimit: 10,
  maxIdle: 10,
  idleTimeout: 60000,
  queueLimit: 15,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0,
  connectTimeout: 1000,
});

const pool2 = mysql.createPool({
  host: config.NODE2_HOST,
  user: config.DB_USER,
  password: config.DB_PASSWORD,
  database: config.DB_NAME,
  port: config.NODE2_PORT,
  waitForConnections: true,
  connectionLimit: 10,
  maxIdle: 10,
  idleTimeout: 60000,
  queueLimit: 15,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0,
  connectTimeout: 1000,
});

export default [pool0, pool1, pool2].map((pool, nodeId) => withFailureSimulation(pool, nodeId));
