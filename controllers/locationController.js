const { getAccessibleLocations } = require("../utils/locationAccess");

/**
 * GET /locations
 *
 * Returns only active locations that the logged-in
 * user is permitted to access.
 */
async function getLocations(req, res, next) {
  try {
    const locations = await getAccessibleLocations(req.user);

    return res.status(200).json({
      success: true,

      data: {
        locations,
        count: locations.length,
      },
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  getLocations,
};
