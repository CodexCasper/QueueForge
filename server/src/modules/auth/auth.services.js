const bcrypt = require("bcrypt");
const authRepository = require("./auth.repository");
const ApiError = require("../../utils/ApiError");

const {
    generateAccessToken,
    generateRefreshToken,
    verifyRefreshToken,
} = require("../../config/jwt");

const register = async ({ name, email, password }) => {
    const existingUser = await authRepository.findByEmail(email);

    if (existingUser) {
        throw new ApiError(409, "User Already Exists");
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await authRepository.create({
        name,
        email,
        password: hashedPassword,
    });

    const payload = {
        id: user.id,
        role: user.role,
    };

    const accessToken = generateAccessToken(payload);
    const refreshToken = generateRefreshToken(payload);

    await authRepository.updateRefreshToken(user.id, refreshToken);

    return {
        user: {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
        },
        accessToken,
        refreshToken,
    };
};

const login = async ({ email, password }) => {
    const user = await authRepository.findByEmail(email);

    if (!user) {
        throw new ApiError(401, "Invalid email or password");
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
        throw new ApiError(401, "Invalid email or password");
    }

    const payload = {
        id: user.id,
        role: user.role,
    };

    const accessToken = generateAccessToken(payload);
    const refreshToken = generateRefreshToken(payload);

    await authRepository.updateRefreshToken(user.id, refreshToken);

    return {
        user: {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
        },
        accessToken,
        refreshToken,
    };
};

const refreshAccessToken = async (refreshToken) => {
    let decoded;
    try {
        decoded = verifyRefreshToken(refreshToken);
    } catch (error) {
        throw new ApiError(401, "Invalid or expired refresh token");
    }

    const user = await authRepository.findById(decoded.id);

    if (!user || user.refreshToken !== refreshToken) {
        throw new ApiError(401, "Refresh token invalid");
    }

    const payload = {
        id: user.id,
        role: user.role,
    };

    const accessToken = generateAccessToken(payload);

    return {
        accessToken,
    };
};

const logout = async (userId) => {
    const user = await authRepository.findById(userId);

    if (!user) {
        throw new ApiError(404, "User not found");
    }

    await authRepository.updateRefreshToken(userId, null);

    return {
        message: "User logged out successfully",
    };
};

module.exports = {
    register,
    login,
    refreshAccessToken,
    logout,
};