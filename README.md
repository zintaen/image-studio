# Image Studio

Nhấp đúp **Image Studio.app** trên Desktop để tạo ảnh. App tự mở ComfyUI và giao diện trên máy tại http://127.0.0.1:8189.

## Cài lần đầu trên Mac Apple Silicon

Cần macOS 14 trở lên, Xcode Command Line Tools (`xcode-select --install`), [uv](https://docs.astral.sh/uv/) hoặc Homebrew và quyền đọc repo riêng tư. Nên có ít nhất 30 GB trống cho cài đặt, cache và swap. Máy thử dùng Apple Silicon. Mức RAM thực tế phụ thuộc model và kích thước ảnh.

```sh
gh auth login
gh repo clone zintaen/image-studio
cd image-studio
./Install.command
```

Nếu đã đăng nhập GitHub thì bỏ qua bước đăng nhập. Cũng có thể clone bằng Git rồi nhấp đúp Install.command trong thư mục vừa clone. Trình cài dùng Homebrew để cài uv nếu thiếu, tải ComfyUI và GGUF theo commit cố định, Python 3.12, các thư viện và khoảng 15,2 GB trọng số từ Hugging Face. Kiểm tra điều khoản của [Omni](https://huggingface.co/chatrlabs/Qwen-Image-2.1-Uncensored-Omni-Quantized) và [Qwen](https://huggingface.co/Comfy-Org/Qwen-Image-2.1) trước khi tải. Mỗi tệp được kiểm tra SHA-256. Chạy lại nếu mạng gián đoạn.

Bản cài mới dùng Q4_K_M và encoder INT8. Dùng `./Install.command BF16` để tải encoder BF16 lớn hơn. Đóng app trước khi cài lại. Trình cài dựng app tại ~/Applications và tạo liên kết Desktop nếu chưa có. Giữ thư mục clone tại chỗ. Nếu di chuyển, chạy lại `zsh macos/build.sh`. Repo không chứa ảnh, lịch sử, cấu hình cá nhân hoặc model.

## Tạo ảnh

- Mặc định là Q4_K_M khi có sẵn và Nhanh 8 bước cho Qwen Image 2.1. Model chọn lần sau được lưu trên máy. Trong Tuỳ chỉnh nâng cao có lựa chọn bộ mã hóa, seed, chi tiết cần tránh.
- Bấm Chạy lại để dùng workflow, seed và ảnh đã lưu. Kết quả có thể thay đổi theo phiên bản engine. Tạo biến thể dùng thiết lập đang chọn, seed mới và mô tả của ảnh trước.
- Chọn Hiệu năng để xem các lần đã đo. Phần dự báo dựa trên mức tăng swap tối đa trong tối đa 10 lần gần nhất với cùng model và encoder. Đây là ước lượng, không đảm bảo đủ bộ nhớ.
- Thư viện có tìm kiếm, đánh dấu yêu thích, 24 ảnh mỗi trang. PNG gốc nằm trong ComfyUI/output. Tệp PNG có thể chứa prompt và thông số tạo ảnh.
- Bấm trái tim trên thẻ ảnh để lọc ảnh yêu thích. Nút thùng rác trên thẻ hoặc Xóa ảnh ở màn hình kết quả sẽ hỏi trước khi chuyển PNG vào Thùng rác của macOS. Studio gỡ lượt đó khỏi lịch sử, báo cáo và mục yêu thích, xóa ảnh thu nhỏ và giữ file tham chiếu. Khôi phục PNG trong Finder không tự khôi phục bản ghi Studio.

## Đóng ứng dụng

Bấm nút đỏ hoặc ⌘Q. Khi còn tác vụ, chọn chờ hoàn tất, hủy và thoát hoặc quay lại. Khi đang chờ, bấm đóng lần nữa để đổi lựa chọn. Trong lúc đóng, Studio tạm ngừng nhận yêu cầu tạo ảnh và nhập model. Chỉ tiến trình do phiên này khởi chạy mới bị dừng. Dịch vụ chạy riêng từ Terminal vẫn do người dùng quản lý.

Mỗi dịch vụ có thư mục tạm theo phiên và tối đa hai file log khoảng 1 MiB mỗi file trong macos. Tiến trình giám sát dọn thư mục và dừng nhóm tiến trình con kể cả khi ứng dụng chính bị buộc thoát. Không xóa file tải dở hỗ trợ tiếp tục, ảnh đầu ra hoặc bộ nhớ đệm model. Sau khi cập nhật mã nguồn, đóng app và chạy `zsh macos/build.sh` để dựng lại gói macOS.

## Model

- Qwen Image 2.1 GGUF cần Qwen3-VL 8B, VAE tương ứng và LoRA Omni Turbo cho chế độ Nhanh.
- SD 1.5 và SDXL Base nhận checkpoint SafeTensors tiêu chuẩn đầy đủ UNet, CLIP và VAE. Dùng Euler 20 hoặc 35 bước, img2img với denoise 0,7. Không dùng LoRA Qwen. Không hỗ trợ checkpoint chỉ có UNet hoặc định dạng pickle.
- Với file trên SSD, chọn Liên kết và dán đường dẫn bằng ⌥⌘C trong Finder. Sau khi đổi điểm gắn ổ, bấm Làm mới. Studio xác minh SHA-256 trước khi cập nhật vị trí. Không tháo ổ trong khi tạo ảnh.
- Tải từ Hugging Face lưu file dở theo SHA-256. Mất mạng sẽ tự thử lại, có thể chọn lại cùng file và ổ để tải tiếp. Máy chủ không hỗ trợ Range sẽ yêu cầu tải từ đầu. Hủy chủ động sẽ dọn file đang tải.

## Bảo trì

Chạy lệnh từ thư mục gốc dự án. setup/runtime.sh kiểm tra hai phiên bản git đã ghim, bản vá cho qwen_image21 và gói Python. Khi thiếu repo hoặc môi trường, script có thể tải lại mã và dựng môi trường Python 3.12 qua uv. Không tải lại trọng số. macos/build.sh dựng lại app bằng Swift, ký ad hoc để chạy cục bộ. Chạy ComfyUI/.venv/bin/python -m unittest -v test_studio test_shutdown test_library khi ComfyUI đang mở để kiểm tra.

studio.sqlite3 là nguồn lịch sử và tuỳ chọn hiện tại, library.json là ảnh chụp trước chuyển đổi. Chạy ComfyUI/.venv/bin/python setup/backup.py để lưu bản sao SQLite nhất quán cùng các file cấu hình. Sao lưu riêng ComfyUI/input/omni-studio, ComfyUI/output và các model khi chuyển máy. Không xóa thư mục backup trước khi đã xác minh bản sao. Thumbnails có thể tạo lại từ PNG.

Dữ liệu đo chi tiết của từng bài kiểm thử nằm trong benchmark. Các số đo RAM toàn máy và swap chịu ảnh hưởng của ứng dụng khác. Thời gian là thời gian xử lý của ComfyUI, không tính tải file hay thời gian chờ.
