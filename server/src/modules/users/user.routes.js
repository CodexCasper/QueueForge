const express = require("express");

const validate = require("../../middleware/validate.middleware");
const authenticate = require("../../middleware/auth.middleware");
const authorize = require("../../middleware/role.middleware");
const userController = require("./user.controller");

const {
    updateProfileSchema,
    changePasswordSchema,
} = require("./user.validation");


const router = express.Router();

// Every users route requires a signed-in DEVELOPER or ADMIN.
router.use(authenticate, authorize("DEVELOPER", "ADMIN"));

/**
 * @route GET api/users/me
 * @description get the respective user id
 * @access private
 * @note here we do not want api/users/123 bcoz that we have already verified through middleware
 * it prevents users from accessing other user profile by preventing api/users/456
 */
router.get("/me", userController.getProfile);

router.patch(
    "/me",
    validate(updateProfileSchema),
    userController.updateProfile
);

router.patch(
    "/change-password",
    validate(changePasswordSchema),
    userController.changePassword
);

module.exports = router;
