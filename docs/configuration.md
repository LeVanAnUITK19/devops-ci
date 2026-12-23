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

### Security Report

Job Security Report chạy sau gate, kể cả khi phát hiện lỗi. Nếu cấu hình không hợp lệ hoặc job gate không tạo được `gate.json`, kiểm tra log trước. Artifact `security-report` được giữ 14 ngày.

| Tệp | Nội dung |
|---|---|
| `security-report.html` | Dashboard offline, bộ lọc, phân trang, in hoặc lưu PDF |
| `security-report.md` | Bảng thống kê, gate và gợi ý để review |
| `security-report.json` | Dữ liệu đã chuẩn hóa, số lượng, trạng thái và xu hướng |
| `ai-analysis.json` | Danh sách gợi ý kèm ưu tiên hoặc lý do không có phản hồi |

**Cách đếm**. Một cảnh báo package có cùng mã, hệ sinh thái, package và phiên bản hiện tại được gộp trên nhiều nguồn. Cấu hình được gộp theo mã và tệp. Giữ mức nghiêm trọng nhất. Hệ thống vẫn hiển thị số lượt phát hiện ban đầu và nguồn liên quan. Tổng từng nguồn có thể lớn hơn tổng đã gộp. Không cộng Gitleaks, lỗi test hay SonarCloud vào số lượng Trivy.

SonarCloud bổ sung bugs, lỗ hổng, code smells, hotspots, coverage, trùng lặp và các rating gần nhất từ nhánh hoặc PR. API có thể không trả đủ chỉ số. Dấu gạch ngang thể hiện thiếu dữ liệu. Quyết định Sonar vẫn dựa vào analysis ID của lần chạy hiện tại.

**Lịch sử**. Cấp `actions: read` trong workflow ứng dụng. CI tìm tối đa 5 lần chạy trước có SHA khác trong 30 lần hoàn tất gần nhất của cùng workflow, nhánh và loại sự kiện. Với PR, chỉ so sánh cùng số PR trong cùng repo. Artifact `security-baseline` lưu dấu vân tay và số liệu tối đa 30 ngày. Nếu không đủ quyền, PR từ fork, khác cấu hình service, mất artifact hoặc quét thiếu, báo cáo không kết luận thay đổi. Một vấn đề không còn được phát hiện chưa chắc đã được sửa, chẳng hạn phiên bản hoặc phạm vi quét có thể thay đổi.

### AI và thông báo

Khai báo dưới đây ở cấp gốc của file cấu hình ứng dụng. AI đề xuất tối đa 6 việc, kèm giả thuyết, cách sửa và bước xác minh. P0 xử lý ngay, P1 ưu tiên trước phát hành, P2 xử lý sớm, P3 bảo trì. Bảng lỗi dùng mức ưu tiên theo severity. Phần gợi ý cho phép AI nâng mức khẩn cấp. Gợi ý sai mã hoặc sai định dạng sẽ bị loại.

```yaml
ai:
  enabled: true
  warnings: true
  provider: gemini
  model: "THAY-BANG-MODEL-ID"
prComment: true
telegram: false
```

- Truyền `AI_API_KEY` đúng provider. Dùng model hỗ trợ JSON với Gemini generateContent hoặc OpenAI Chat Completions. Chọn `provider: openai` nếu dùng OpenAI. Hạn mức và chi phí phụ thuộc tài khoản.
- Chỉ gửi dữ liệu của tối đa 12 check lỗi hoặc có cảnh báo, tối đa 5 finding mỗi check. Loại dòng trùng trước khi gửi. Dữ liệu có thể gồm tên service, mã lỗi, metric, phiên bản và tên dependency. Không gửi diff, nội dung tệp, log gốc hay giá trị secret. Với lỗi build/test, hệ thống phân loại từ log. Với Sonar, hệ thống dùng các điều kiện Quality Gate lỗi và chỉ số tổng hợp. AI không có quyền thực thi lệnh, sửa code hay merge.
- Khi bật AI, mặc định phân tích cả cảnh báo dù gate đạt. Đặt `warnings: false` nếu chỉ muốn phân tích các check thất bại. AI không chạy khi thiếu key, không có vấn đề phù hợp hoặc PR từ fork. Mỗi yêu cầu có thời hạn 30 giây.
- Gemini gọi tối đa 3 lần khi gặp lỗi mạng, hết thời gian, HTTP 408, 429, 5xx hoặc gợi ý sai định dạng. Thời gian chờ lần lượt là 2 và 4 giây, có thể lâu hơn theo `Retry-After`. Nếu phải chờ quá 15 giây, gặp lỗi xác thực hoặc bị chặn do nội dung thì dừng. Mỗi lần thử có thể tính vào hạn mức API. Xem `attempts` trong `ai-analysis.json` để biết số lần gọi. Kết quả AI không thay đổi quyết định của gate. Đọc lại gợi ý trước khi áp dụng.
- `prComment` cập nhật comment của GitHub Actions trên PR nội bộ, cần `pull-requests: write`. Nếu không bật comment, đọc trong job summary. `telegram` chỉ báo push bị chặn, gửi tên repo và liên kết CI, cần `TELEGRAM_BOT_TOKEN` và `TELEGRAM_CHAT_ID`.
- Kiểm thử offline bằng `npm run demo` dùng dữ liệu giả và không gọi API trả phí.

## Quyền và dữ liệu

- Repo gọi cấp quyền đọc contents. Hai job advice và publish kế thừa quyền của caller. Chỉ cấp pull-requests write khi cần ghi comment và packages write khi cần phát hành. Các job còn lại giới hạn ở contents read. Khi thư viện private, cho phép caller trong Actions access và truyền `CI_READ_TOKEN` chỉ có quyền đọc contents của devops-ci để checkout script. Checkout tắt lưu credentials. Không chuyển token thư viện cho test.
- Xem người có quyền push vào repo ứng dụng là người tin cậy. Dùng branch protection, yêu cầu review file workflow, config và Dockerfile. Dùng CODEOWNERS cho thay đổi chính sách. Chính sách gate nằm trong repo CI. Bảo vệ cả tham chiếu SHA của workflow ở caller.
- Tránh in dữ liệu nhạy cảm trong log test và Docker build. Đặt .dockerignore phù hợp, không COPY file .env. Archive Docker được lưu dưới dạng artifact một ngày cho push có bật publish trước khi gate quyết định phát hành. Hạn chế quyền tải artifact. Báo cáo tổng hợp lưu 7 ngày, báo cáo từng bước lưu 5 ngày.
- Không đặt token của AWS hay quyền triển khai trong CI. Mặc định chỉ build và kiểm tra. GHCR nhận các image đạt yêu cầu sau khi gate chung qua. Nếu publish một trong nhiều service lỗi, các image đã push trước đó vẫn có thể tồn tại. Chỉ dùng output images sau khi toàn bộ bước publish và digests thành công.
- Phiên bản action ngoài repo được cố định theo SHA. Cập nhật SHA và kiểm tra lại trước khi phát hành phiên bản dùng chung. Với Trivy và Gitleaks, cập nhật đồng thời URL và SHA256 trong scripts/tools.sh.
