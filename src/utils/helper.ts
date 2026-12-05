export const validateNepaliPhoneNumber = (_: any, value: string): Promise<void> => {
  if (!value) {
    return Promise.reject(new Error("Please enter a phone number"));
  }

  // Normalize input by removing all non-digit characters
  const normalized = value.replace(/\D/g, "");

  // Check for mobile numbers
  if (normalized.startsWith("977")) {
    const number = normalized.slice(3);
    if (
      number.length === 10 &&
      (number.startsWith("98") || number.startsWith("97"))
    ) {
      return Promise.resolve();
    }
  } else if (normalized.startsWith("98") || normalized.startsWith("97")) {
    if (normalized.length === 10) {
      return Promise.resolve();
    }
  }

  // Check for telephone numbers
  if (normalized.startsWith("977")) {
    const number = normalized.slice(3);
    if (number.length >= 7 && number.length <= 9 && number.match(/^[1-9]/)) {
      return Promise.resolve();
    }
  } else if (normalized.startsWith("0")) {
    if (
      normalized.length >= 8 &&
      normalized.length <= 10 &&
      normalized.match(/^0[1-9]/)
    ) {
      return Promise.resolve();
    }
  }

  return Promise.reject(
    new Error(
      "Please enter a valid Nepali phone number (e.g., 9841234567 or 01-1234567)"
    )
  );
};

export function objectToFormData(obj: Record<string, any>): FormData {
  const formData = new FormData();

  function appendValue(key: string, value: any): void {
    if (value === null || value === undefined || value === "") {
      return;
    }

    if (Array.isArray(value)) {
      // Check if the array contains only File objects
      if (value.every(item => item instanceof File)) {
        value.forEach(file => {
          formData.append(key, file);
        });
      } else {
        // Handle other arrays with indexed keys
        value.forEach((item, index) => {
          appendValue(`${key}[${index}]`, item);
        });
      }
    } else if (value instanceof File) {
      formData.append(key, value);
    } else if (typeof value === "object" && value !== null) {
      Object.entries(value).forEach(([subKey, subValue]) => {
        appendValue(`${key}[${subKey}]`, subValue);
      });
    } else {
      formData.append(key, String(value));
    }
  }

  Object.entries(obj).forEach(([key, value]) => {
    appendValue(key, value);
  });

  return formData;
}

export function removeFalsyValuesHandler<T>(obj: T): T {
  if (Array.isArray(obj)) {
    return obj
      .map((item) => removeFalsyValuesHandler(item))
      .filter((item) => !(item == null || item === "")) as T; // remove null, undefined, ''
  } else if (obj !== null && typeof obj === "object") {
    return Object.entries(obj).reduce((acc, [key, value]) => {
      const cleanedValue = removeFalsyValuesHandler(value);
      if (
        cleanedValue !== null &&
        cleanedValue !== undefined &&
        cleanedValue !== ""
      ) {
        acc[key] = cleanedValue;
      }
      return acc;
    }, {} as any) as T;
  } else {
    return obj;
  }
}


export function capitalizeFirstWord(str: string): string {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
}


export function getLocationIdFromHtml(htmlString: string | null | undefined): string | null {
  if (!htmlString) return null;

  const parser = new DOMParser();
  const doc: Document = parser.parseFromString(htmlString, "text/html");

  const element = doc.querySelector<HTMLElement>("[data-location-id]");

  return element?.dataset?.locationId ?? null;
}

const SAFE_DIRECT_URL_PREFIXES = ["http://", "https://", "blob:", "data:"];

function encodePathSegments(pathname: string): string {
  return pathname
    .split("/")
    .map((segment) => {
      if (!segment) return segment;
      try {
        return encodeURIComponent(decodeURIComponent(segment));
      } catch {
        return encodeURIComponent(segment);
      }
    })
    .join("/");
}

function getApiBaseUrl(): string {
  return (
    import.meta.env.VITE_API_URL ||
    (typeof process !== "undefined" && process.env?.VITE_API_URL) ||
    "http://localhost:5555"
  )
    .trim()
    .replace(/\/+$/, "");
}

function isApiUploadHost(urlObj: URL, apiBaseUrl: string): boolean {
  const host = urlObj.hostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1") {
    return true;
  }
  try {
    const apiUrlObj = new URL(apiBaseUrl);
    if (urlObj.origin === apiUrlObj.origin) {
      return true;
    }
  } catch {
    // Ignore malformed API base URL
  }
  return host === "eraescape.com" || host.endsWith(".eraescape.com");
}

/**
 * Builds a full URL from a relative API path (e.g., 'uploads/images/file.jpg').
 * Resolves against VITE_API_URL, process.env.VITE_API_URL, or defaults to http://localhost:5555.
 */
export function buildImageUrl(path?: string): string {
  if (!path) return "";
  const trimmed = path.trim();
  if (!trimmed) return "";

  if (SAFE_DIRECT_URL_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    return trimmed;
  }

  if (trimmed.startsWith("//")) {
    return trimmed;
  }

  const normalized = trimmed.replace(/\\/g, "/");
  const [rawPath, ...queryParts] = normalized.split("?");
  const encodedPath = encodePathSegments(rawPath.replace(/^\/+/, ""));
  const querySuffix = queryParts.length > 0 ? `?${queryParts.join("?")}` : "";
  return `${getApiBaseUrl()}/${encodedPath}${querySuffix}`;
}

/**
 * Returns ordered fetch-safe URL candidates for uploaded assets that require CORS
 * (such as WebGL 360° equirectangular textures fetched via fetch/FileLoader).
 *
 * Prefers the same-origin `/uploads/...` path first so Vite's dev/preview proxy
 * and same-origin production Nginx serve the file without cross-origin CORS blocks,
 * then falls back to the direct API URL if `/uploads` is not proxied on this host.
 */
export function buildCorsSafeUploadUrls(path?: string): string[] {
  if (!path) return [];
  const trimmed = path.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith("blob:") || trimmed.startsWith("data:")) {
    return [trimmed];
  }

  const apiBaseUrl = getApiBaseUrl();
  const candidates: string[] = [];
  const pushUnique = (url: string) => {
    if (url && !candidates.includes(url)) {
      candidates.push(url);
    }
  };

  if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("//")) {
    try {
      const normalizedUrl = trimmed.startsWith("//")
        ? `${typeof window !== "undefined" ? window.location.protocol : "https:"}${trimmed}`
        : trimmed;
      const urlObj = new URL(normalizedUrl);
      const isUploadPath = urlObj.pathname.startsWith("/uploads/");
      const currentOrigin =
        typeof window !== "undefined" ? window.location.origin : "";

      if (isUploadPath && isApiUploadHost(urlObj, apiBaseUrl)) {
        const relativeUploadUrl = `${encodePathSegments(urlObj.pathname)}${urlObj.search}`;
        pushUnique(relativeUploadUrl);
        if (urlObj.origin !== currentOrigin) {
          pushUnique(`${urlObj.origin}${relativeUploadUrl}`);
        }
        return candidates;
      }

      pushUnique(normalizedUrl);
      return candidates;
    } catch {
      pushUnique(trimmed);
      return candidates;
    }
  }

  const normalized = trimmed.replace(/\\/g, "/");
  const [rawPath, ...queryParts] = normalized.split("?");
  const cleanRelative = encodePathSegments(rawPath.replace(/^\/+/, ""));
  const querySuffix = queryParts.length > 0 ? `?${queryParts.join("?")}` : "";
  const relativeWithLeadingSlash = `/${cleanRelative}${querySuffix}`;
  const directUrl = `${apiBaseUrl}/${cleanRelative}${querySuffix}`;

  if (cleanRelative.startsWith("uploads/")) {
    pushUnique(relativeWithLeadingSlash);
    const currentOrigin =
      typeof window !== "undefined" ? window.location.origin : "";
    if (!currentOrigin || !directUrl.startsWith(`${currentOrigin}/`)) {
      pushUnique(directUrl);
    }
    return candidates;
  }

  pushUnique(directUrl);
  return candidates;
}

