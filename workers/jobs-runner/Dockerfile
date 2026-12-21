# The jobs runner's image: main of seq23/boss-os (public) with its dependencies installed. No secret
# is baked in; each run gets only its own job's secrets from the runner Worker at start.
FROM node:24-slim
# gh (GitHub's CLI, from its official apt repository) for the jobs that read or switch workflows and artifacts;
# container-job.sh signs it in from the job's own GITHUB_SEQ23_PAT, never a baked-in token.
RUN apt-get update && apt-get install -y --no-install-recommends git openssh-client ca-certificates bash curl \
  && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
  && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
  && apt-get update && apt-get install -y --no-install-recommends gh \
  && rm -rf /var/lib/apt/lists/*
# The Claude command-line tool, from Anthropic's own installer (https://code.claude.com/docs/en/setup), for the
# claude_seat lane: jobs whose models are Claude routes only (legal watch, life review) reach her plan through it.
# No sign-in is baked in: a run that lists ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN gets it from the runner at start.
RUN curl -fsSL https://claude.ai/install.sh | bash && /root/.local/bin/claude --version
ENV PATH="/root/.local/bin:${PATH}"
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 BOSS_OS_REPO=/app
RUN git clone --depth 1 https://github.com/seq23/boss-os.git /app
WORKDIR /app
RUN npm ci --no-audit --no-fund
COPY scripts/ops/container-job.sh /usr/local/bin/container-job
RUN chmod +x /usr/local/bin/container-job
ENTRYPOINT ["/usr/local/bin/container-job"]
