import { describe, expect, it } from "vitest";
import {
  encodeAbiParameters,
  hashTypedData,
  keccak256,
  stringToHex,
  type Address,
  type Hex,
} from "viem";

/** UniswapV2ERC20 の公開定数 PERMIT_TYPEHASH */
const UNI_V2_PERMIT_TYPEHASH =
  "0x6e71edae12b1b97f4d1f60370fef10105fa2faae0126114a169c64845d6126c9" as Hex;

const permitTypesCorrect = {
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

const permitTypesWrongDeadlineFirst = {
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "deadline", type: "uint256" },
    { name: "nonce", type: "uint256" },
  ],
} as const;

describe("Uniswap V2 permit typed data", () => {
  it("TYPEHASH は value,nonce,deadline の順の型文字列と一致する", () => {
    const correct = keccak256(
      stringToHex("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"),
    );
    const wrong = keccak256(
      stringToHex("Permit(address owner,address spender,uint256 value,uint256 deadline,uint256 nonce)"),
    );
    expect(correct).toBe(UNI_V2_PERMIT_TYPEHASH);
    expect(wrong).not.toBe(UNI_V2_PERMIT_TYPEHASH);
  });

  it("hashTypedData の構造体ハッシュが abi.encode(TYPEHASH, owner, spender, value, nonce, deadline) と一致する", () => {
    const owner = "0xBa8b97c7728f8517F97309ad46c53E2330c196a1" as Address;
    const spender = "0xFE644AA3e5C9B3901822627A237F5e4C2d012690" as Address;
    const verifyingContract = "0x70f29757878fbd9035298f76b57b5686dcdb8934" as Address;
    const value = 165541878338368122n;
    const nonce = 0n;
    const deadline = 1796656588n;
    const domain = {
      name: "Nutri-Matic V2",
      version: "1",
      chainId: 421018001,
      verifyingContract,
    };
    const message = { owner, spender, value, nonce, deadline };

    const digest = hashTypedData({
      domain,
      types: permitTypesCorrect,
      primaryType: "Permit",
      message,
    });
    const domainSep = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "uint256" },
          { type: "address" },
        ],
        [
          keccak256(
            stringToHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
          ),
          keccak256(stringToHex("Nutri-Matic V2")),
          keccak256(stringToHex("1")),
          421018001n,
          verifyingContract,
        ],
      ),
    );
    const structHash = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "address" },
          { type: "address" },
          { type: "uint256" },
          { type: "uint256" },
          { type: "uint256" },
        ],
        [UNI_V2_PERMIT_TYPEHASH, owner, spender, value, nonce, deadline],
      ),
    );
    const packed = keccak256(("0x1901" + domainSep.slice(2) + structHash.slice(2)) as Hex);
    expect(digest).toBe(packed);

    const wrongDigest = hashTypedData({
      domain,
      types: permitTypesWrongDeadlineFirst,
      primaryType: "Permit",
      message: { owner, spender, value, deadline, nonce },
    });
    expect(wrongDigest).not.toBe(packed);
  });
});
