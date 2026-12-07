const authService = require("../auth/auth.services");
const asyncHandler = require("../../utils/asyncHandler");
const ApiError = require("../../utils/ApiError");

const {
    registerSchema,
    loginSchema,
} = require("./auth.validation");

const REFRESH_COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

const getCookieOptions = () => ({
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
});

const register = asyncHandler(async (req, res) => {
    const validatedData = registerSchema.parse(req.body);

    const result = await authService.register(validatedData);

    res.cookie("refreshToken", result.refreshToken, {
        ...getCookieOptions(),
        maxAge: REFRESH_COOKIE_MAX_AGE,
    });

    return res.status(201).json({
        success: true,
        data: {
            user: result.user,
            accessToken: result.accessToken,
        },
    });
});

const login = asyncHandler(async (req, res) => {
    const validatedData = loginSchema.parse(req.body);

    const result = await authService.login(validatedData);

    res.cookie("refreshToken", result.refreshToken, {
        ...getCookieOptions(),
        maxAge: REFRESH_COOKIE_MAX_AGE,
    });

    return res.status(200).json({
        success: true,
        data: {
            user: result.user,
            accessToken: result.accessToken,
        },
    });
});

const refreshAccessToken = asyncHandler(async (req, res) => {
    const refreshToken = req.cookies?.refreshToken;

    if (!refreshToken) {
        throw new ApiError(401, "Refresh Token not found");
    }

    const result = await authService.refreshAccessToken(refreshToken);

    return res.status(200).json({
        success: true,
        data: result,
    });
});

const logout = asyncHandler(async (req, res) => {
    await authService.logout(req.user.id);

    res.clearCookie("refreshToken", getCookieOptions());

    return res.status(200).json({
        success: true,
        message: "Logged Out Successfully",
    });
});

module.exports = {
    register,
    login,
    refreshAccessToken,
    logout,
};