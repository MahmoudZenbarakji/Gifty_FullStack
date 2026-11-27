# The Next.js apps already send X-Frame-Options, X-Content-Type-Options, Referrer-Policy and
# Permissions-Policy. nginx adds only what the apps cannot know about (TLS termination).
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
add_header Cross-Origin-Opener-Policy "same-origin" always;
