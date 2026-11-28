import dotenv from 'dotenv';
dotenv.config();

const config ={
    NODE_ID: process.env.NODE_ID,
    PORT: process.env.PORT,
    NODE0_HOST: process.env.NODE0_HOST,
    NODE1_HOST: process.env.NODE1_HOST,
    NODE2_HOST: process.env.NODE2_HOST,
    DB_USER: process.env.DB_USER,
    DB_PASSWORD: process.env.DB_PASSWORD,
    DB_NAME: process.env.DB_NAME,
    DB_PORT: Number(process.env.DB_PORT),
};

export default config;