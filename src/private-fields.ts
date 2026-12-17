const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The details of a person that Garmin gives in a profile: an object that has one is a profile. */
const PROFILE_KEYS =
  /^(garminGUID|userName|fullName|firstName|lastName|emailAddress|email|phoneNumber|birthDate|profileIm(age|g)\w*)$/i;

/** Ids of the user, their devices and daily records, at any depth: they help no answer and identify the user. */
const PRIVATE_KEYS =
  /^(userProfile(Pk|Id)|userId|profileId|owner\w*|userInfoDto|displayName|deviceId|unitId|serialNumber|userDailySummaryId|uuid|samplePk)$/i;

/** Whether `key` of `holder` is private. `id` and `location` are so only in a profile or around its `userData`: elsewhere they can be an activity or a place. */
const isPrivate = (holder: object, key: string) =>
  PRIVATE_KEYS.test(key) ||
  PROFILE_KEYS.test(key) ||
  (/^(id|location)$/i.test(key) &&
    Object.keys(holder).some((k) => PROFILE_KEYS.test(k) || k === "userData"));

/** An object with the id of a device as the key of each value: the answer gets a list in its place. */
const byDevice = (v: unknown): v is Record<string, unknown> =>
  isObject(v) &&
  Object.keys(v).length > 0 &&
  Object.entries(v).every(([k, x]) => isObject(x) && String(x.deviceId) === k);

/** A tool result: the JSON without private keys and without the keys `drop` names. */
export function toJson(value: unknown, drop?: (key: string, v: unknown) => boolean): string {
  const dropped = (holder: object, k: string, v: unknown) =>
    isPrivate(holder, k) || drop?.(k, v) === true;
  // an object of dropped keys only (activityUUID: { uuid }), at any depth, goes too; not an empty {} itself
  const emptied = (v: unknown): boolean =>
    isObject(v) &&
    Object.keys(v).length > 0 &&
    Object.entries(v).every(([k, x]) => dropped(v, k, x) || emptied(x));
  // the root always stays, so the answer is JSON; an item of ids only leaves its array (a null would count as an entry)
  return JSON.stringify(value, function (this: object, k: string, v: unknown) {
    if (k !== "" && (dropped(this, k, v) || emptied(v))) return undefined;
    const list = byDevice(v) ? Object.values(v) : v;
    return Array.isArray(list) ? list.filter((x) => !emptied(x)) : list;
  });
}
