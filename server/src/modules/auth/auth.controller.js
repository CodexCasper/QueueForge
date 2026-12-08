const authService = require("../auth/auth.services");
const asyncHandler = require("../../utils/asyncHandler");
const ApiError = require("../../utils/ApiError");
const {
    REFRESH_COOKIE_NAME,
    setRefreshCookie,
    clearRefreshCookie,
} = require("../../config/cookies");

const {
    registerSchema,
    loginSchema,
} = require("./auth.validation");

const getRequestMeta = (req) => ({
    userAgent: req.get("user-agent"),
    ipAddress: req.ip,
});

const register = asyncHandler(async (req, res) => {
    const validatedData = registerSchema.parse(req.body);

    const result = await authService.register(validatedData, getRequestMeta(req));

    setRefreshCookie(res, result.refreshToken);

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

    const result = await authService.login(validatedData, getRequestMeta(req));

    setRefreshCookie(res, result.refreshToken);

    return res.status(200).json({
        success: true,
        data: {
            user: result.user,
            accessToken: result.accessToken,
        },
    });
});

const refreshAccessToken = asyncHandler(async (req, res) => {
    const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];

    if (!refreshToken) {
        throw new ApiError(401, "Refresh Token not found");
    }

    let result;
    try {
        result = await authService.refreshAccessToken(
            refreshToken,
            getRequestMeta(req)
        );
    } catch (error) {
        // Any rejected refresh (invalid, expired, reused) invalidates the cookie client-side.
        if (error.statusCode === 401) {
            clearRefreshCookie(res);
        }
        throw error;
    }

    setRefreshCookie(res, result.refreshToken);

    return res.status(200).json({
        success: true,
        data: {
            accessToken: result.accessToken,
        },
    });
});

const logout = asyncHandler(async (req, res) => {
    await authService.logout(req.cookies?.[REFRESH_COOKIE_NAME]);

    clearRefreshCookie(res);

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
