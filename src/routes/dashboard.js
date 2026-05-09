const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { fetchDashboard } = require('../controllers/settingsController');

const router = express.Router();

// GET /api/dashboard — stats + recent logs
router.get('/', requireAuth, fetchDashboard);

module.exports = router;
