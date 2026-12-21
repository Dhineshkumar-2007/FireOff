// [MEMBER 2] Forest Survey of India (FSI) SMS Coordinate Parser
// Example SMS: "FSI Fire Alert: Lat 11.4102, Lon 76.6950, Nilgiris North"

export function parseFsiSms(smsText) {
  const latMatch = smsText.match(/Lat[:\s]+([0-9.]+)/i);
  const lonMatch = smsText.match(/Lon[:\s]+([0-9.]+)/i);
  if (!latMatch || !lonMatch) return null;

  return {
    x: 20,
    y: 28,
    rawLat: parseFloat(latMatch[1]),
    rawLon: parseFloat(lonMatch[1])
  };
}
