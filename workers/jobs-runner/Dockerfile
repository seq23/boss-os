# The jobs runner's image: main of seq23/boss-os (public) with its dependencies installed. No secret
# is baked in; each run gets only its own job's secrets from the runner Worker at start.
FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates bash \
  && rm -rf /var/lib/apt/lists/*
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 BOSS_OS_REPO=/app
RUN git clone --depth 1 https://github.com/seq23/boss-os.git /app
WORKDIR /app
RUN npm ci --no-audit --no-fund
COPY scripts/ops/container-job.sh /usr/local/bin/container-job
RUN chmod +x /usr/local/bin/container-job
ENTRYPOINT ["/usr/local/bin/container-job"]
