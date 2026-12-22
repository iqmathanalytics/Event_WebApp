import api from "./api";

export async function joinEventPresale(eventId, payload) {
  const response = await api.post(`/events/${eventId}/presale`, payload);
  return response.data;
}

export async function fetchEventPresale(eventId) {
  const response = await api.get(`/events/${eventId}/presale`);
  return response.data;
}
