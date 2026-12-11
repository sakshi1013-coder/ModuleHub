const path = require('path');
const request = require('supertest');
const mongoose = require('mongoose');

process.env.MONGODB_URI = 'mongodb://localhost:27017/modulehub_test';
process.env.JWT_SECRET = 'test_jwt_secret_key';

const { app } = require('../server');
const User = require('../models/User');
const Company = require('../models/Company');
const dbConnect = require('../../api/lib/dbConnect');
const apiApp = require('../../api/index');

describe('ModuleHub Registration & MongoDB Connectivity', () => {
    beforeAll(async () => {
        if (mongoose.connection.readyState === 0) {
            await mongoose.connect(process.env.MONGODB_URI);
        }
    });

    afterAll(async () => {
        await User.deleteMany({});
        await Company.deleteMany({});
        await mongoose.connection.close();
    });

    beforeEach(async () => {
        await User.deleteMany({});
        await Company.deleteMany({});
    });

    it('should register a valid company and hash password in MongoDB', async () => {
        const res = await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'company',
                companyName: 'Acme Corp',
                email: 'Admin@Acme.com',
                password: 'password123',
            });

        expect(res.statusCode).toBe(200);
        expect(res.body).toHaveProperty('token');
        expect(res.body).toHaveProperty('companyCode');
        expect(res.body.companyCode).toMatch(/^CMP-\d{5}$/);
        expect(res.body.user.email).toBe('admin@acme.com');
        expect(res.body.user.role).toBe('admin');

        const savedUser = await User.findOne({ email: 'admin@acme.com' });
        expect(savedUser).toBeTruthy();
        expect(savedUser.password).not.toBe('password123');

        const savedCompany = await Company.findOne({ companyEmail: 'admin@acme.com' });
        expect(savedCompany).toBeTruthy();
        expect(savedCompany.members).toHaveLength(1);
    });

    it('should register a valid employee with a valid company code (case-insensitive)', async () => {
        const companyRes = await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'company',
                companyName: 'Beta Labs',
                email: 'founder@betalabs.com',
                password: 'password123',
            });

        const code = companyRes.body.companyCode.toLowerCase();

        const empRes = await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'employee',
                name: 'Jane Developer',
                email: 'jane@betalabs.com',
                password: 'password123',
                companyCode: code,
                role: 'developer',
            });

        expect(empRes.statusCode).toBe(200);
        expect(empRes.body).toHaveProperty('token');
        expect(empRes.body.accountType).toBe('employee');
        expect(empRes.body.user.role).toBe('developer');
    });

    it('should reject duplicate email registration with 400', async () => {
        await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'company',
                companyName: 'Dup Corp',
                email: 'dup@corp.com',
                password: 'password123',
            });

        const res = await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'company',
                companyName: 'Dup Corp 2',
                email: 'DUP@corp.com',
                password: 'password123',
            });

        expect(res.statusCode).toBe(400);
        expect(res.body.msg).toMatch(/User already exists/);
    });

    it('should allow two users with the same derived name or email prefix to register and log in', async () => {
        const first = await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'company',
                companyName: 'Company One',
                email: 'sakshi@companya.com',
                password: 'password123',
            });
        expect(first.statusCode).toBe(200);

        const second = await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'company',
                companyName: 'Company Two',
                email: 'sakshi@companyb.com',
                password: 'password456',
            });
        expect(second.statusCode).toBe(200);
        expect(second.body.user.username).not.toBe(first.body.user.username);

        const loginSecond = await request(app)
            .post('/api/auth/login')
            .send({
                email: 'sakshi@companyb.com',
                password: 'password456',
            });
        expect(loginSecond.statusCode).toBe(200);
        expect(loginSecond.body).toHaveProperty('token');
    });

    it('should return 400 validation error when email is missing', async () => {
        const res = await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'company',
                companyName: 'No Email Corp',
                password: 'password123',
            });

        expect(res.statusCode).toBe(400);
        expect(res.body.msg).toBe('Email is required');
    });

    it('should return 400 validation error when password is missing', async () => {
        const res = await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'company',
                companyName: 'No Pass Corp',
                email: 'nopass@corp.com',
            });

        expect(res.statusCode).toBe(400);
        expect(res.body.msg).toBe('Password is required');
    });

    it('should return 400 validation error for empty or whitespace company code and not create user', async () => {
        const emptyRes = await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'employee',
                name: 'No Code Employee',
                email: 'nocode@corp.com',
                password: 'password123',
                companyCode: '',
            });

        expect(emptyRes.statusCode).toBe(400);
        expect(emptyRes.body.msg).toBe('Company Code is required');

        const spaceRes = await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'employee',
                name: 'Space Code Employee',
                email: 'spacecode@corp.com',
                password: 'password123',
                companyCode: '   ',
            });

        expect(spaceRes.statusCode).toBe(400);
        expect(spaceRes.body.msg).toBe('Company Code is required');

        const created = await User.findOne({ email: { $in: ['nocode@corp.com', 'spacecode@corp.com'] } });
        expect(created).toBeNull();
    });

    it('should trim leading/trailing spaces on valid company code and accept employee signup', async () => {
        const companyRes = await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'company',
                companyName: 'Trim Labs',
                email: 'founder@trimlabs.com',
                password: 'password123',
            });

        const paddedCode = `  ${companyRes.body.companyCode.toLowerCase()}  `;

        const empRes = await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'employee',
                name: 'Trimmed Employee',
                email: 'emp@trimlabs.com',
                password: 'password123',
                companyCode: paddedCode,
                role: 'developer',
            });

        expect(empRes.statusCode).toBe(200);
        expect(empRes.body).toHaveProperty('token');
        expect(empRes.body.user.company).toBeTruthy();
    });

    it('should return 400 validation error for invalid company code and not create user', async () => {
        const res = await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'employee',
                name: 'Test Employee',
                email: 'emp@corp.com',
                password: 'password123',
                companyCode: 'CMP-00000',
            });

        expect(res.statusCode).toBe(400);
        expect(res.body.msg).toBe('Invalid Company Code');

        const created = await User.findOne({ email: 'emp@corp.com' });
        expect(created).toBeNull();
    });

    it('should login an existing user after registration', async () => {
        await request(app)
            .post('/api/auth/register')
            .send({
                accountType: 'company',
                companyName: 'Login Corp',
                email: 'login@corp.com',
                password: 'password123',
            });

        const res = await request(app)
            .post('/api/auth/login')
            .send({
                email: 'Login@corp.com',
                password: 'password123',
            });

        expect(res.statusCode).toBe(200);
        expect(res.body).toHaveProperty('token');
        expect(res.body.user.email).toBe('login@corp.com');
    });

    it('should share the exact same Mongoose instance between dbConnect and models', () => {
        expect(dbConnect.mongoose).toBe(User.base);
        expect(dbConnect.mongoose).toBe(Company.base);
        expect(dbConnect.mongoose).toBe(mongoose);
    });

    it('should connect via Vercel api/index.js from disconnected state and register a user without buffering timeout', async () => {
        await mongoose.connection.close();
        global._mongooseCache = { conn: null, promise: null };
        expect(dbConnect.getReadyState()).toBe(0);

        const res = await request(apiApp)
            .post('/api/auth/register')
            .send({
                accountType: 'company',
                companyName: 'Serverless Corp',
                email: 'serverless@corp.com',
                password: 'password123',
            });

        expect(res.statusCode).toBe(200);
        expect(dbConnect.getReadyState()).toBe(1);
        expect(res.body).toHaveProperty('token');
        expect(res.body).toHaveProperty('companyCode');

        const loginRes = await request(apiApp)
            .post('/api/auth/login')
            .send({
                email: 'serverless@corp.com',
                password: 'password123',
            });

        expect(loginRes.statusCode).toBe(200);
        expect(loginRes.body).toHaveProperty('token');
    });

    it('should reconnect cleanly when a warm container has stale cached.conn and cached.promise after disconnect', async () => {
        await mongoose.connection.close();
        global._mongooseCache = { conn: null, promise: null };

        await dbConnect();
        expect(global._mongooseCache.conn).toBeTruthy();
        expect(global._mongooseCache.promise).toBeTruthy();
        expect(dbConnect.getReadyState()).toBe(1);

        // Simulate idle socket disconnect on a warm serverless container
        await mongoose.connection.close();
        expect(dbConnect.getReadyState()).toBe(0);

        const res = await request(apiApp)
            .post('/api/auth/register')
            .send({
                accountType: 'company',
                companyName: 'Warm Reconnect Corp',
                email: 'warm@corp.com',
                password: 'password123',
            });

        expect(res.statusCode).toBe(200);
        expect(dbConnect.getReadyState()).toBe(1);
        expect(res.body).toHaveProperty('token');
    });

    it('should return 503 on Vercel serverless API when MONGODB_URI is missing or has placeholder text, and clear failed promise for retry', async () => {
        const prevUri = process.env.MONGODB_URI;
        const prevCache = global._mongooseCache;

        try {
            await mongoose.connection.close();
            global._mongooseCache = { conn: null, promise: null };
            delete process.env.MONGODB_URI;

            await expect(dbConnect()).rejects.toThrow(/MONGODB_URI environment variable is missing/);
            expect(global._mongooseCache.promise).toBeNull();

            const missingRes = await request(apiApp)
                .post('/api/auth/register')
                .send({ accountType: 'company', email: 'a@b.com', password: 'password123' });

            expect(missingRes.statusCode).toBe(503);
            expect(missingRes.body.msg).toMatch(/Database unavailable/);

            process.env.MONGODB_URI = 'mongodb+srv://<db_username>:<db_password>@<cluster-url>/modulehub';
            const placeholderRes = await request(apiApp)
                .post('/api/auth/register')
                .send({ accountType: 'company', email: 'a@b.com', password: 'password123' });

            expect(placeholderRes.statusCode).toBe(503);
            expect(placeholderRes.body.error).toMatch(/unreplaced placeholder text/i);
            expect(placeholderRes.body.error).not.toContain('mongodb+srv://');
            expect(global._mongooseCache.promise).toBeNull();
        } finally {
            process.env.MONGODB_URI = prevUri;
            global._mongooseCache = prevCache;
            if (mongoose.connection.readyState === 0) {
                await mongoose.connect(prevUri);
            }
        }
    });

    it('should return 200 and CORS header on GET /api health check', async () => {
        const res = await request(apiApp).get('/api');
        expect(res.statusCode).toBe(200);
        expect(res.body.message).toBe('ModuleHub API is running');
        expect(res.headers['access-control-allow-origin']).toBe('*');
    });
});
