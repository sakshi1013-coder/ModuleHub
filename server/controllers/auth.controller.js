const User = require('../models/User');
const Company = require('../models/Company');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

// Helper to generate "CMP-XXXXX"
const generateCompanyCode = () => {
    const randomNum = Math.floor(10000 + Math.random() * 90000); // 5 digit number
    return `CMP-${randomNum}`;
};

exports.register = async (req, res) => {
    let createdCompanyId = null;
    try {
        const {
            accountType, // 'employee' | 'company'
            username,
            name, // User might send 'name' or 'username'. We'll map to 'username' model field.
            email,
            password,
            companyName,
            companyCode,
            domain,
            role
        } = req.body || {};

        if (!['employee', 'company'].includes(accountType)) {
            return res.status(400).json({ msg: 'Account type must be employee or company' });
        }

        if (!email || typeof email !== 'string' || !email.trim()) {
            return res.status(400).json({ msg: 'Email is required' });
        }
        const normalizedEmail = email.trim().toLowerCase();

        if (!password || typeof password !== 'string') {
            return res.status(400).json({ msg: 'Password is required' });
        }
        if (password.length < 6) {
            return res.status(400).json({ msg: 'Password must be at least 6 characters' });
        }

        const hasExplicitUsername = typeof username === 'string' && username.trim().length > 0;
        let effectiveUsername = String(
            hasExplicitUsername ? username : (name || normalizedEmail.split('@')[0])
        ).trim();

        if (hasExplicitUsername && effectiveUsername.length < 3) {
            return res.status(400).json({ msg: 'Username must be at least 3 characters' });
        }
        if (!hasExplicitUsername && effectiveUsername.length < 3) {
            effectiveUsername = `${effectiveUsername}_${Math.floor(100 + Math.random() * 900)}`;
        }

        const jwtSecret = process.env.JWT_SECRET;
        if (!jwtSecret) {
            console.error('ERROR: JWT_SECRET environment variable is not set');
            return res.status(500).json({ msg: 'Server configuration error' });
        }

        // 1. Check if user email already exists
        const existingUser = await User.findOne({ email: normalizedEmail });
        if (existingUser) {
            return res.status(400).json({ msg: 'User already exists' });
        }

        // 2. Ensure unique username: reject only if caller explicitly chose a taken username;
        //    otherwise disambiguate derived display names / email prefixes automatically.
        const existingUsername = await User.findOne({ username: effectiveUsername });
        if (existingUsername) {
            if (hasExplicitUsername) {
                return res.status(400).json({ msg: 'Username is already taken' });
            }
            const baseUsername = effectiveUsername;
            let candidate = `${baseUsername}_${Math.floor(1000 + Math.random() * 9000)}`;
            while (await User.findOne({ username: candidate })) {
                candidate = `${baseUsername}_${Math.floor(1000 + Math.random() * 9000)}`;
            }
            effectiveUsername = candidate;
        }

        let company;
        let userRole = 'developer';

        if (accountType === 'company') {
            // --- CREATE COMPANY ---
            if (!companyName || typeof companyName !== 'string' || !companyName.trim()) {
                return res.status(400).json({ msg: 'Company Name is required' });
            }

            const existingCompany = await Company.findOne({ companyEmail: normalizedEmail });
            if (existingCompany) {
                return res.status(400).json({ msg: 'Company with this email already exists' });
            }

            // Generate unique code CMP-XXXXX
            let code = generateCompanyCode();
            while (await Company.findOne({ companyCode: code })) {
                code = generateCompanyCode();
            }

            const finalDomain = (typeof domain === 'string' && domain.trim())
                ? domain.trim()
                : normalizedEmail.split('@')[1];

            company = new Company({
                companyName: companyName.trim(),
                companyEmail: normalizedEmail,
                companyCode: code,
                domain: finalDomain,
                members: []
            });

            await company.save();
            createdCompanyId = company._id;
            userRole = 'admin';
        } else {
            // --- EMPLOYEE JOIN ---
            if (!companyCode || typeof companyCode !== 'string' || !companyCode.trim()) {
                return res.status(400).json({ msg: 'Company Code is required' });
            }

            const normalizedCode = companyCode.trim().toUpperCase();
            company = await Company.findOne({ companyCode: normalizedCode });
            if (!company) {
                return res.status(400).json({ msg: 'Invalid Company Code' });
            }

            if (role && !['developer', 'maintainer'].includes(role)) {
                return res.status(400).json({ msg: 'Invalid role' });
            }
            userRole = role || 'developer';
        }

        // 3. Hash password & create user
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        const newUser = new User({
            username: effectiveUsername,
            email: normalizedEmail,
            password: hashedPassword,
            accountType,
            role: userRole,
            company: company._id
        });

        await newUser.save();

        // 4. Update Company Members
        company.members.push(newUser._id);
        await company.save();
        createdCompanyId = null;

        // 5. Issue JWT
        const payload = { user: { id: newUser.id } };
        const token = jwt.sign(payload, jwtSecret, { expiresIn: 360000 });

        return res.json({
            token,
            user: newUser,
            accountType: newUser.accountType,
            ...(accountType === 'company' ? { companyCode: company.companyCode } : {})
        });
    } catch (err) {
        if (createdCompanyId) {
            try {
                await Company.findByIdAndDelete(createdCompanyId);
            } catch (cleanupErr) {
                console.error('Company cleanup error:', cleanupErr.message);
            }
        }

        console.error('Registration error:', err);
        if (err.name === 'ValidationError') {
            return res.status(400).json({ msg: err.message, error: err.message });
        }
        if (err.code === 11000) {
            return res.status(400).json({ msg: 'User already exists', error: err.message });
        }
        const errorMessage = err.message || 'Server Error';
        return res.status(500).json({ msg: errorMessage, error: errorMessage });
    }
};

exports.login = async (req, res) => {
    const { email, password } = req.body || {};
    try {
        if (!email || typeof email !== 'string' || !email.trim() || !password || typeof password !== 'string') {
            return res.status(400).json({ msg: 'Email and password are required' });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const user = await User.findOne({ email: normalizedEmail }).populate('company');
        if (!user) return res.status(400).json({ msg: 'Invalid Credentials' });

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(400).json({ msg: 'Invalid Credentials' });

        const jwtSecret = process.env.JWT_SECRET;
        if (!jwtSecret) {
            console.error('ERROR: JWT_SECRET environment variable is not set');
            return res.status(500).json({ msg: 'Server configuration error' });
        }
        const payload = { user: { id: user.id } };
        const token = jwt.sign(payload, jwtSecret, { expiresIn: 360000 });

        return res.json({
            token,
            user,
            accountType: user.accountType
        });
    } catch (err) {
        console.error('Login error:', err);
        const errorMessage = err.message || 'Server Error';
        return res.status(500).json({ msg: errorMessage, error: errorMessage });
    }
};

exports.getMe = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select('-password').populate('company');
        res.json(user);
    } catch (err) {
        console.error('GetMe error:', err);
        const errorMessage = err.message || 'Server Error';
        res.status(500).json({ msg: errorMessage, error: errorMessage });
    }
};
