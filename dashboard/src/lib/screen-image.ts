const signature = Buffer.from("89504e470d0a1a0a", "hex");
const end = Buffer.from("0000000049454e44ae426082", "hex");

// Some BlueStacks ADB builds exit successfully before their PNG stream is complete.
export function completeScreenPng(image: Buffer) {
  return image.length >= 45 && image.subarray(0, 8).equals(signature) && image.subarray(-12).equals(end);
}
