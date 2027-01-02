# The build context contains the unpacked release archive in app/.
FROM --platform=$BUILDPLATFORM node:26-trixie-slim AS data
RUN mkdir /data

FROM node:26-trixie-slim
WORKDIR /app
COPY app/ ./
COPY --from=data --chown=10001:10001 /data /data
ENV HOST=0.0.0.0 PORT=8080 DATABASE_PATH=/data/flasher.sqlite OBJECT_DIR=/data/objects
USER 10001:10001
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["node", "dist/native/cli.js"]
CMD ["serve"]
