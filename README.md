# devops-ci

[![Kiểm thử CI](https://github.com/LeVanAnUITK19/devops-ci/actions/workflows/self-test.yml/badge.svg)](https://github.com/LeVanAnUITK19/devops-ci/actions/workflows/self-test.yml)

Một workflow GitHub Actions dùng chung cho **Node.js, Python và Java Maven**. Mỗi repo chỉ cần hai file YAML để chạy test, quét bảo mật và xem báo cáo trên pull request hoặc sau khi push.

![Test, quét mã và kiểm tra Docker chạy song song. Quality gate quyết định cho phép phát hành lên GHCR hoặc chặn và chuyển lỗi cho AI phân tích.](docs/pipeline.gif)

**Quality gate** chặn phát hành khi test lỗi, thiếu báo cáo bắt buộc, lộ secret hoặc Trivy phát hiện mức HIGH, CRITICAL hay UNKNOWN. Khi bật AI, Gemini hoặc OpenAI gợi ý nguyên nhân, cách sửa và bước kiểm tra bằng tiếng Việt. AI không thay đổi kết quả kiểm tra.

## Xem Security Report

Vào **Actions → chọn lần chạy → Artifacts → security-report**. Giải nén rồi mở `security-report.html` bằng trình duyệt. Báo cáo hoạt động offline, kể cả khi tắt AI. Tệp Markdown và JSON nằm trong cùng thư mục.

![Dashboard minh họa số lỗi Trivy, xu hướng và thứ tự xử lý từ P0 đến P3](docs/security-report.png)

- Bấm mức độ trên biểu đồ để lọc. Tìm theo mã lỗi, package hoặc service. Xem phiên bản đang dùng và bản vá nếu Trivy cung cấp.
- Xem vấn đề mới, còn tồn tại và không còn xuất hiện trong tối đa 12 lần quét. Cần quyền `actions: read` và một lần quét trước cùng phạm vi.
- [Bật AI](docs/configuration.md#ai-và-thông-báo) để xếp ưu tiên từ P0 (xử lý ngay) đến P3 (bảo trì). Đề xuất chỉ mang tính tư vấn.

## Dùng trong repo ứng dụng

1. Chép [caller.yml](examples/caller.yml) vào `.github/workflows/ci.yml`. Đổi `main` trong phần `branches` nếu cần. Khi dùng lâu dài, thay `@main` trong `uses` bằng SHA của commit đã duyệt.
2. Tạo `.github/devops-ci.yml` theo [mẫu cấu hình](examples/devops-ci.yml). Ví dụ dưới đây dành cho API Node.js có `package-lock.json` và `npm test` trong thư mục `backend`.
3. Mở pull request rồi xem **Actions → CI → gate**. Xem **Security Report** để đọc thống kê.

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
npm run report:demo
```

Mở `reports/security-report.html` để thử bộ lọc với dữ liệu mô phỏng. Trên GitHub, bản mẫu nằm trong artifact `demo-dashboard`. Khi push vào `main`, job `audit` chạy kiểm tra thật trên chính repo này và xuất `security-report` riêng.

Để thử build và quét Docker thật với [API mẫu](examples/nodejs), chọn **[Actions → CI platform tests](https://github.com/LeVanAnUITK19/devops-ci/actions/workflows/self-test.yml) → Run workflow**. Lần chạy này không đẩy image.
