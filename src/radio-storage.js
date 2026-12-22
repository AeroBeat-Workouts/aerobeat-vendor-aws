import themes from '../../aerobeat-bsgen-service/src/domain/radio-stations.json' with { type: 'json' };

// The client resolves the same cover key for the free preview and the Pro list.
const stations = themes.map(theme => ({ potd: true, ...theme, cover: theme.id, tier: 'pro' }));

export function createRadioStorage(blobs) {
  return {
    stations,
    async readDay(date) {
      const bytes = await blobs.get(`stations/${date}.json`);
      if (!bytes) return null;
      const day = JSON.parse(new TextDecoder().decode(bytes));
      if (day.date !== date || !day.stations) throw new Error('Unexpected radio schedule date or format');
      return day;
    },
  };
}
