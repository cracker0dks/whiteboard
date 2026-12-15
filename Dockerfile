FROM node:26 AS base

# Create app directory
RUN mkdir -p /opt/app
WORKDIR /opt/app

# Install app dependencies
COPY ./package.json package-lock.json ./
RUN npm install

# Bundle frontend
COPY src ./src
COPY assets ./assets
COPY config ./config
COPY scripts ./scripts
RUN npm run build

#####################
# Final image
#####################

FROM node:26-alpine
ENV NODE_ENV=production

LABEL maintainer="cracker0dks"

# Create app directory
RUN mkdir -p /opt/app
WORKDIR /opt/app

COPY ./package.json ./package-lock.json config.default.yml ./
RUN npm install --omit=dev --ignore-scripts

COPY scripts ./scripts
COPY --from=base /opt/app/dist ./dist

EXPOSE 8080
ENTRYPOINT ["sh", "-c", "exec npm run start -- \"$@\"", "--"]