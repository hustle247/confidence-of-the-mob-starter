module.exports = {
    reactStrictMode: true,
    images: {
        formats: ['image/avif', 'image/webp'],
        deviceSizes: [640, 750, 828, 1080, 1200],
    },
    outputFileTracingExcludes: {
        '*': [
            './public/**',
            './.ask-fred-local/**',
            './tests/**',
            './evals/**',
            './scripts/**',
            './supabase/**',
            './workers/**',
        ],
    },
};