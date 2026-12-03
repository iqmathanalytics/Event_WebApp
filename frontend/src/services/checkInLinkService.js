import api, { optionalAuthRequest } from "./api";

export async function fetchEventCheckInLinks(eventId) {
  const response = await api.get(`/events/${eventId}/check-in-links`);
  return response.data;
}

export async function createEventCheckInLink(eventId, { label } = {}) {
  const response = await api.post(`/events/${eventId}/check-in-links`, {
    label: label || undefined
  });
  return response.data;
}

export async function revokeEventCheckInLink(eventId, linkId) {
  const response = await api.post(`/events/${eventId}/check-in-links/${linkId}/revoke`);
  return response.data;
}

export async function activateEventCheckInLink(eventId, linkId) {
  const response = await api.post(`/events/${eventId}/check-in-links/${linkId}/activate`);
  return response.data;
}

export async function deleteEventCheckInLink(eventId, linkId) {
  const response = await api.delete(`/events/${eventId}/check-in-links/${linkId}`);
  return response.data;
}

export async function fetchPublicCheckInLinkInfo(token) {
  const response = await api.get(`/public/check-in/link/${encodeURIComponent(token)}`, {
    ...optionalAuthRequest,
    skipAuthRefresh: true,
    timeout: 8000
  });
  return response.data;
}
