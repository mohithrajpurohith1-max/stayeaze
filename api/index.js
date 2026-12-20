// Vercel Serverless Function entry point sharing StayEaze request handling.
const { handleRequest } = require('../server');

module.exports = (req, res) => handleRequest(req, res);
