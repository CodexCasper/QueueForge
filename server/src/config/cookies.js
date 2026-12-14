const REFRESH_COOKIE_NAME = "refreshToken";
const REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const getCookieOptions = () => ({
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/auth",
});

const setRefreshCookie = (res, token) => {
    res.cookie(REFRESH_COOKIE_NAME, token, {
        ...getCookieOptions(),
        maxAge: REFRESH_COOKIE_MAX_AGE_MS,
    });
};

const clearRefreshCookie = (res) => {
    res.clearCookie(REFRESH_COOKIE_NAME, getCookieOptions());
};

module.exports = {
    REFRESH_COOKIE_NAME,
    setRefreshCookie,
    clearRefreshCookie,
};
