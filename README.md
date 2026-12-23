# devops-ci

[![Kiểm thử CI](https://github.com/LeVanAnUITK19/devops-ci/actions/workflows/self-test.yml/badge.svg)](https://github.com/LeVanAnUITK19/devops-ci/actions/workflows/self-test.yml)

Một workflow GitHub Actions dùng chung cho **Node.js, Python và Java Maven**. Mỗi repo chỉ cần hai file YAML để chạy test, quét bảo mật và xem báo cáo trên pull request hoặc sau khi push.

![Test, quét mã và kiểm tra Docker chạy song song. Quality gate quyết định cho phép phát hành lên GHCR hoặc chặn và chuyển lỗi cho AI phân tích.](docs/pipeline.gif)

**Quality gate** chặn phát hành khi test lỗi, thiếu báo cáo bắt buộc, lộ secret hoặc Trivy phát hiện mức HIGH, CRITICAL hay UNKNOWN. Khi bật AI, Gemini hoặc OpenAI gợi ý nguyên nhân, cách sửa và bước kiểm tra bằng tiếng Việt. AI không thay đổi kết quả kiểm tra.

## Dùng trong repo ứng dụng

1. Chép [caller.yml](examples/caller.yml) vào `.github/workflows/ci.yml`. Đổi `main` trong phần `branches` nếu cần. Khi dùng lâu dài, thay `@main` trong `uses` bằng SHA của commit đã duyệt.
2. Tạo `.github/devops-ci.yml` theo [mẫu cấu hình](examples/devops-ci.yml). Ví dụ dưới đây dành cho API Node.js có `package-lock.json` và `npm test` trong thư mục `backend`.
3. Mở pull request rồi xem **Actions → CI → gate**. Tải artifact `ci-report` để đọc báo cáo JSON.

```yaml
services:
  - name: api
    directory: backend
    language: nodejs
    version: "22"
    # dockerfile: Dockerfile  # Bỏ dấu # để build và quét backend/Dockerfile
```

Mặc định, workflow chạy test, Trivy và Gitleaks. **AI và phát hành image đều tắt**. Để đẩy image lên GitHub Container Registry (GHCR), khai báo Dockerfile, bật `publish: true` và cấp `packages: write` trong caller. Chỉ push lên nhánh mặc định đã qua gate mới được phát hành.

[Mẫu nhiều service](examples/monorepo.yml) · [SonarCloud, AI, thông báo và quyền](docs/configuration.md) · [Ngưỡng kiểm tra](config/quality-gate.json) · [Workflow chính](.github/workflows/ci.yml)

## Thử ngay trong devops-ci

Dùng Node.js 22 hoặc 24. Demo mô phỏng lỗi HIGH và phản hồi AI, nên **BLOCKED** là kết quả mong đợi. Không cần API key.

```sh
npm ci --ignore-scripts
npm test
npm run demo
```

Để thử build và quét Docker thật với [API mẫu](examples/nodejs), chọn **[Actions → CI platform tests](https://github.com/LeVanAnUITK19/devops-ci/actions/workflows/self-test.yml) → Run workflow**. Lần chạy này không đẩy image.
