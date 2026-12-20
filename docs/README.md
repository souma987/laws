# ドキュメントと出典

このディレクトリにある資料と、その出典をまとめています。

| ファイル | 内容 | 出典 |
|---|---|---|
| `XMLSchemaForJapaneseLaw_v3.xsd` | 法令標準XMLスキーマ | [e-Gov 法令検索: XMLSchemaForJapaneseLaw_v3.xsd](https://laws.e-gov.go.jp/file/XMLSchemaForJapaneseLaw_v3.xsd) |
| `LawIdNamingConvention.pdf` | 法令IDの命名規則 | [e-Gov 法令検索: LawIdNamingConvention.pdf](https://laws.e-gov.go.jp/file/LawIdNamingConvention.pdf) |
| `lawapi-v2.yaml` | 法令API Version 2 の OpenAPI 仕様 | [e-Gov 法令検索: lawapi-v2.yaml](https://laws.e-gov.go.jp/api/2/swagger-ui/lawapi-v2.yaml) |
| `law-data-structure.md` | 法令本文APIのレスポンス構造と画面での扱いを整理した文書 | 上記の法令API Version 2 仕様および文書内に記載した法令APIの取得例に基づく。 |
| `law-text-cache.md` | 法令本文のブラウザキャッシュ（Cache Storage / 最新履歴インデックス）の動作 | 実装（`js/law-data.js`、`js/law-reader.js`）に基づく。 |

上の3つの仕様ファイルは、e-Gov 法令検索が公開する資料です。
