import api, { optionalAuthRequest } from "./api";

function withLinkToken(config = {}, linkToken) {
  const token = String(linkToken || "").trim();
  if (!token) {
    return config;
  }
  return {
    ...config,
    ...optionalAuthRequest,
    skipAuthRefresh: true,
    headers: {
      ...(config.headers || {}),
      "X-Check-In-Link-Token": token
    }
  };
}

export async function lookupCheckInTicket(code, { linkToken } = {}) {
  const response = await api.get(
    "/public/check-in/verify",
    withLinkToken(
      {
        params: { code: String(code || "").trim() },
        timeout: 8000
      },
      linkToken
    )
  );
  return response.data;
}

export async function checkInTicket(code, { linkToken } = {}) {
  const response = await api.post(
    "/public/check-in",
    { code: String(code || "").trim() },
    withLinkToken({ timeout: 8000 }, linkToken)
  );
  return response.data;
}
