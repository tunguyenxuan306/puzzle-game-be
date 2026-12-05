export const productionFrontendOrigin = 'https://puzzle-game-fe.vercel.app'

export function getAllowedOrigins(
  nodeEnv = process.env.NODE_ENV,
  configuredOrigins = process.env.CORS_ORIGIN,
) {
  const origins = new Set([productionFrontendOrigin])

  if (nodeEnv !== 'production') {
    const localOrigins = configuredOrigins
      ?.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean)

    for (const origin of localOrigins?.length ? localOrigins : ['http://localhost:5173']) {
      origins.add(origin)
    }
  }

  return [...origins]
}

export const allowedOrigins = getAllowedOrigins()

export function isOriginAllowed(origin?: string) {
  return !origin || allowedOrigins.includes(origin)
}

export function createSocketCorsOptions() {
  return {
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    credentials: false,
  }
}

const credentialedAuthPaths = new Set([
  '/api/v1/auth/register',
  '/api/v1/auth/login',
  '/api/v1/auth/google',
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
])

export function isCredentialedAuthPath(path: string) {
  return credentialedAuthPaths.has(path)
}
