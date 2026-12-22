import api from "./api";

export async function joinEventWaitlist(eventId, payload) {
  const response = await api.post(`/events/${eventId}/waitlist`, payload);
  return response.data;
}

export async function fetchEventWaitlist(eventId) {
  const response = await api.get(`/events/${eventId}/waitlist`);
  return response.data;
}
