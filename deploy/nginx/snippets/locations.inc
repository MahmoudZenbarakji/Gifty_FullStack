location = /edge-health {
  access_log off;
  default_type text/plain;
  return 200 "ok\n";
}

location ~ /\.(?!well-known) {
  deny all;
  return 404;
}

# Login, OTP verification and OTP requests: tight per-IP limit on top of the API's own counters.
location ~ ^/api/(session/|bff/auth/otp/) {
  limit_req zone=gifty_session burst=20 nodelay;
  include /etc/nginx/snippets/proxy.inc;
}

location / {
  limit_req zone=gifty_general burst=100 nodelay;
  limit_conn gifty_conn 50;
  include /etc/nginx/snippets/proxy.inc;
}
