# Cấu hình devops-ci

## Workflow gọi

| Input | Mặc định | Ý nghĩa |
|---|---|---|
| `config-path` | `.github/devops-ci.yml` | Đường dẫn từ repo ứng dụng |
| `require-sonar` | false | Buộc cấu hình ít nhất một Sonar project |
| `publish` | false | Cho phép đẩy image khi push lên nhánh mặc định và gate thành công |

Chấp nhận push, pull_request và workflow_dispatch. Không dùng pull_request_target. Trong caller, chỉ khai báo các secrets cần thiết. Workflow dùng một lần cho cả repo, tối đa 12 service. Dùng một lần gọi mỗi workflow run để tránh trùng tên artifact.

## Các trường YAML

`services` bắt buộc, là danh sách gồm những trường dưới đây. Ví dụ đầy đủ tại [monorepo.yml](../examples/monorepo.yml).

| Trường | Quy ước |
|---|---|
| `name` | Tên duy nhất, bắt đầu bằng chữ thường, tối đa 40 ký tự gồm chữ thường, số và dấu gạch ngang |
| `directory` | Mặc định `.`, tương đối từ root repo. Đây cũng là Docker build context |
| `language` | `nodejs` mặc định, hoặc `java`, `python` |
| `version` | Node 22/24, Java 17/21/25, Python 3.11–3.14. Viết dạng chuỗi |
| `testScript` | Tên npm script, mặc định `test`. Không truyền lệnh shell |
| `lint` | Khi true chạy `npm run lint` trước khi test. Chỉ hỗ trợ Node |
| `coverage` | Đường dẫn LCOV kết thúc bằng .info từ thư mục service. Script test Node phải tạo file này. Tính tổng LH / LF của cả bộ test |
| `dockerfile` | Đường dẫn từ thư mục service. Bỏ trường này nếu không build container |
| `sonar.organization` và `sonar.projectKey` | Khai báo cả hai để bật SonarCloud. Mỗi service một project key riêng |

Node dùng `package-lock.json` và `npm ci`. Python cần `requirements.txt` có pytest và chạy `python -m pytest`. Java dùng Maven với `pom.xml`, chạy `mvn -B -ntp verify`. Khi bật Sonar cho Java cần `target/classes`. Mỗi service có file dependency riêng, chưa hỗ trợ workspace chỉ có một lockfile chung, Gradle hay pnpm. Đường dẫn dùng dấu /, không có khoảng trắng hoặc thành phần .. . Không khai báo secret trong YAML.

### SonarCloud

Đặt `SONAR_TOKEN` trong Actions secrets của ứng dụng và truyền qua caller. Cấu hình project trên sonarcloud.io dùng CI analysis. Đặt quy tắc loại thư mục build, test hoặc vendor trong `sonar-project.properties` của service. Scanner đợi tối đa 300 giây. Token phải đọc được CE task và Quality Gate. Thiếu token, thiếu task hoặc API thất bại sẽ chặn release. Với fork PR không có secrets, Sonar đã bật cũng sẽ chặn. Đánh giá thay đổi ở nhánh tin cậy trước khi đưa vào nhánh chính.

### AI và thông báo

```yaml
ai:
  enabled: true
  provider: gemini
  model: "THAY-BANG-MODEL-ID"
prComment: true
telegram: false
```

- Truyền `AI_API_KEY` đúng provider. Dùng model hỗ trợ JSON với Gemini generateContent hoặc OpenAI Chat Completions. Chọn `provider: openai` nếu dùng OpenAI. Hạn mức và chi phí phụ thuộc tài khoản.
- Chỉ gửi dữ liệu của tối đa 12 check lỗi, tối đa 5 finding mỗi check. Loại dòng trùng trước khi gửi. Dữ liệu có thể gồm tên service, mã lỗi, metric, phiên bản và tên dependency. Không gửi diff, nội dung tệp, log gốc hay giá trị secret. Với lỗi build/test, hệ thống phân loại từ log. Với Sonar, hệ thống dùng các điều kiện Quality Gate lỗi. AI không có quyền thực thi lệnh, sửa code hay merge.
- AI không chạy nếu gate đạt, thiếu key hoặc PR từ fork. Quá 30 giây, vượt giới hạn đầu vào, hết quota hoặc phản hồi sai định dạng sẽ có ghi chú thay vì làm hỏng gate. Đọc lại gợi ý trước khi áp dụng.
- `prComment` cập nhật comment của GitHub Actions trên PR nội bộ, cần `pull-requests: write`. Nếu không bật comment, đọc trong job summary. `telegram` chỉ báo push bị chặn, gửi tên repo và liên kết CI, cần `TELEGRAM_BOT_TOKEN` và `TELEGRAM_CHAT_ID`.
- Kiểm thử offline bằng `npm run demo` dùng dữ liệu giả và không gọi API trả phí.

## Quyền và dữ liệu

- Repo gọi cấp quyền đọc contents. Hai job advice và publish kế thừa quyền của caller. Chỉ cấp pull-requests write khi cần ghi comment và packages write khi cần phát hành. Các job còn lại giới hạn ở contents read. Khi thư viện private, cho phép caller trong Actions access và truyền `CI_READ_TOKEN` chỉ có quyền đọc contents của devops-ci để checkout script. Checkout tắt lưu credentials. Không chuyển token thư viện cho test.
- Xem người có quyền push vào repo ứng dụng là người tin cậy. Dùng branch protection, yêu cầu review file workflow, config và Dockerfile. Dùng CODEOWNERS cho thay đổi chính sách. Chính sách gate nằm trong repo CI. Bảo vệ cả tham chiếu SHA của workflow ở caller.
- Tránh in dữ liệu nhạy cảm trong log test và Docker build. Đặt .dockerignore phù hợp, không COPY file .env. Archive Docker được lưu dưới dạng artifact một ngày cho push có bật publish trước khi gate quyết định phát hành. Hạn chế quyền tải artifact. Báo cáo tổng hợp lưu 7 ngày, báo cáo từng bước lưu 5 ngày.
- Không đặt token của AWS hay quyền triển khai trong CI. Mặc định chỉ build và kiểm tra. GHCR nhận các image đạt yêu cầu sau khi gate chung qua. Nếu publish một trong nhiều service lỗi, các image đã push trước đó vẫn có thể tồn tại. Chỉ dùng output images sau khi toàn bộ bước publish và digests thành công.
- Phiên bản action ngoài repo được cố định theo SHA. Cập nhật SHA và kiểm tra lại trước khi phát hành phiên bản dùng chung. Với Trivy và Gitleaks, cập nhật đồng thời URL và SHA256 trong scripts/tools.sh.
