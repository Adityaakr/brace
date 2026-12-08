/**
 * A real World order, as GET /api/world/order returned it on bracemarkets.com
 * (Dec 8 2026, WXSOL60M-26DEC081600-60, $1 Up) for a throwaway wallet that
 * holds nothing: v0, the wallet pays and signs first, World's Lander
 * (LanderCPY8…) signs last, two compute-budget instructions, then DFlow's
 * swap through three lookup tables. `tables` holds the entries it loads,
 * read from mainnet the same minute. Never signed or sent.
 */
export const WORLD_ORDER_V0 = "AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAIBAgcP98MJxNUO8pWLmGASyUTZIECgJt5bASQZ0T+JG0SntwUEPPluowjkLI/IUnSwun+sGq7hEcX+S4dG94/BXM0lJ7tacyQUn1g7VStCB0XaS+m621hqZ9H/qOKM32hnlF7EShxL3G0HjfpAXOo0ZlN7tGQLqzZyCTIVuJ0pW413++jcJmhbVSXLUTD28MOSYSuuKBI6oTOXxsGxdY1B26Y6AwZGb+UhFzL/7K26csOb57yM5bvF9xJrLEObOkAAAAC140oU4rxzSGkO4fWvXe7WVThAo22quGCwUGBzvcA8EGLvp6bO+h/itptv5ZkfCvS4L3xtzPDqtPWjqs92al2cAwUABQIkkQQABQAJA2UAAAAAAAAABikZHhYAHQYGGBoGDQEXABUEAxESHyAUEwAEAg8NCx8OHAYHBhsMCRAKCJIB+MaekeF1h8gFAAAAJclWS8DJ+utWVLs5XjJy52LOxJE+ZEXyK8pYYdEj4YQAZYaLSNQrPZpZ05E9mT2HJ1OZfeBXCGontGii+rHxaAvb640cAADWfQkEAAAxAQAAABUkDwAAAAAABi0nQEIPAAAAAABBOQEAAAACAFdDDwAAAAAA8QAACgDiUBAAAAAAAGQAAAADFASotUqpoowbQQL99GKJc4wcRItRF4w6yRvI6/WL+voD7bKzCwAsAQUGNwwKB8K+Bf7bDah1FGMgtSd3ztIwZ/MDmU0dxzE+YHXOxorHB2cHBggBBwkKBQBpKBbz/l5vqQvTCqgVJ6xN+lbdhP6n0mRBXUHdR9jfmQX5+vz79wA=";

export const WORLD_ORDER_LVBH = 457071699;

/** Lookup table → index → address, for the entries the order loads. */
export const WORLD_ORDER_TABLES: Record<string, Record<number, string>> = {
  "2M9Gv8Ew3iXUTzxKZ2Mh3tkG2NrPdBtN7iU2GbQLgvbj": {
    "0": "11111111111111111111111111111111",
    "1": "Sysvar1nstructions1111111111111111111111111",
    "5": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    "6": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
    "7": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
    "10": "8xeaWCsJYxRoudEZGJWURdfrtFhLYZz9b4iHJnW5tb3d",
    "12": "prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM",
    "44": "MNFSTqtC93rEfYHB6hF82sKdZpUDFWkViLByLd1k1Ms",
    "55": "Tri3NG4HkZ6DddYPKoX2ehgkqFtDuej9Aspw5BmvSo4",
    "178": "Ae52671Qs6UYCdvCmiEw3DVSNq3yfjMaZ3AjQHxJkw24",
    "179": "Fw7d4wF9mCvbmsgEfvXRrgBiocTbEzKiHwheBNJXhDrh",
    "190": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    "194": "CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH",
    "237": "7J84ok7BNWEvAawftpkfsGHZCiWy3NNUSxSkZ3cwerdA"
  },
  "QQSBTFAJ1GzHbxSbgMiFb84Jx3Mhzr61zVS9ycU83in": {
    "1": "6TZGAjTj8r861biHD7nAhdJcR4UVpextbiYZLnz8cT2b",
    "5": "GYPd4NiVujJWYB8a2hLu9izLraoHHeeua14z8vkXGDqL",
    "6": "sYqQTwh2CmrKkHRDiQhkqybF7hvj2eMNC53LTgZud9C",
    "7": "BiHGCJ25cpG75mgy6iwmMrNMb33xtWhgxx592xMXVWAN",
    "8": "25mJ63g5QdBwPbNuvLy9EGgJuXWEJo2tJ3Vfr3o77bYr",
    "9": "CJeUh5kpyJTJL9uZ3GzzJ5XrFChPro3HMn2wmitcgaA8",
    "10": "FH8BoP2KDzWqSUW46X6wyE4PPAh3WmpaBkSubvLNcz1b"
  },
  "85VGJJWfxxNy1Q16DkmPZ8bycBZJKcpZaBhB1frp1Noi": {
    "247": "E1XDrrALLZJuzicaw7xBfQeSsFCWsZ6tY3dthWuB7GiU",
    "249": "2foKAwvuvKfHjuVK6NjFG94cCTPCYWxbKRDjva9CtiJj",
    "250": "6EcioYG5g5svhRS3dL28JKp7VytCf86WPe9dNWVY95oJ",
    "251": "CEVSvJaTqjw5L6XbLKZU47icRhCBdeQFW3wgrkdHuJ5r",
    "252": "8xfHvnXttXuePBdWcHmrp6EJ79obnMF7ZPNW49ibj6L1"
  }
};
