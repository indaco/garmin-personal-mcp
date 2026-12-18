# From the root of the repository, after "pnpm build" there and in remote/:
#   docker build -f remote/Dockerfile -t garmin-personal-mcp-remote .
# on the system of the builder: an image for another processor needs no emulation. Each digest is for all
# processors; Dependabot updates it
FROM --platform=$BUILDPLATFORM busybox:1@sha256:850f8d5ddea5167d5818f023fbbf809d9dcffc9d3c844e597e26b27b401ab7d5 AS state
RUN mkdir -m 700 /state
# the short command: "docker compose exec garmin remote doctor"
RUN printf '%s\n' '#!/nodejs/bin/node --disable-warning=ExperimentalWarning' 'import("/app/dist/main.js");' > /remote \
  && chmod 755 /remote

# Node.js and its system libraries only: no shell, no package manager
FROM gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe
LABEL org.opencontainers.image.source=https://github.com/indaco/garmin-personal-mcp \
  org.opencontainers.image.description="garmin-personal-mcp over HTTPS, with a login for one owner (preview)" \
  org.opencontainers.image.licenses=MIT
ENV NODE_ENV=production GARMIN_REMOTE_LISTEN=0.0.0.0 GARMIN_REMOTE_STATE_DIR=/state HOME=/state PATH=/nodejs/bin
WORKDIR /app
COPY package.json LICENSE THIRD-PARTY-NOTICES.md ./node_modules/@indaco/garmin-personal-mcp/
COPY dist ./node_modules/@indaco/garmin-personal-mcp/dist
COPY prompts ./node_modules/@indaco/garmin-personal-mcp/prompts
COPY LICENSE remote/package.json remote/THIRD-PARTY-NOTICES.md ./
COPY remote/dist ./dist
COPY --from=state /remote /nodejs/bin/remote
# 1000 is the first user on most Linux systems: the container can then read that user's key file
COPY --from=state --chown=1000:1000 /state /state
USER 1000:1000
VOLUME /state
EXPOSE 8788
ENTRYPOINT ["node", "--disable-warning=ExperimentalWarning", "dist/main.js"]
CMD ["serve"]
