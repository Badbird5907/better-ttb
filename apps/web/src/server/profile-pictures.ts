/** Big enough for the largest place it shows, on a high-density screen. */
const PICTURE_SIZE = 96;

/**
 * Where to look for someone's picture, best first: the one from Google, then
 * their Gravatar. Either can turn out to be missing.
 */
export async function profilePictures(user: {
  email: string;
  image?: string | null | undefined;
}): Promise<string[]> {
  const pictures = [await gravatarUrl(user.email)];

  if (user.image && isGooglePicture(user.image)) {
    pictures.unshift(user.image);
  }

  return pictures;
}

/**
 * Whether Google hosts the picture. Signing up with a password accepts any
 * `image`, so without this someone could sign up with another person's email
 * and have that person's browser load an address of their choosing.
 */
function isGooglePicture(image: string): boolean {
  if (!URL.canParse(image)) {
    return false;
  }

  const { protocol, hostname } = new URL(image);

  return protocol === "https:" && hostname.endsWith(".googleusercontent.com");
}

async function gravatarUrl(email: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(email.trim().toLowerCase()),
  );
  const hash = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

  // `d=404` makes a missing picture fail to load, instead of a stand-in.
  return `https://gravatar.com/avatar/${hash}?d=404&s=${PICTURE_SIZE}`;
}
