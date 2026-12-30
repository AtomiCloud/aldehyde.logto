# The browser and the stand-ins of fork/harness/account-linking.sh. It is built with the internet; it runs without.
FROM mcr.microsoft.com/playwright:v1.49.0-jammy
WORKDIR /probe
RUN npm init -y >/dev/null && npm install --no-audit --no-fund playwright@1.49.0
COPY stand-in.mjs drive.mjs connect-google.mjs ./
