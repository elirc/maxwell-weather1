// Vercel serves the built frontend as static files and does not run server.js, so the
// Express app (the /api routes) runs here as one serverless function. See vercel.json.
import { createApp } from '../server.js'

export default createApp({ proxy: process.env.TRUST_PROXY || 'true' })
