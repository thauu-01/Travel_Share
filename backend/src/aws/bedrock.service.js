import mongoose from 'mongoose';
import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { isAWSEnabled, awsConfig } from './aws.config.js';
import { publishMetric } from './cloudwatch.service.js';
import { analyzeReviewsWithComprehend } from './comprehend.service.js';
import { analyzeImageBytes } from './rekognition.service.js';
import { calculateRouteMatrix, optimizeWaypointOrder } from './location.service.js';
import { retrieveAndGenerate } from './bedrock.rag.service.js';
import Place from '../models/Place.js';

const DESTINATION_MOCK_PRESETS = {
  'đà nẵng': {
    label: 'Đà Nẵng',
    activities: [
      { name: 'Bãi biển Mỹ Khê', time: '07:00 - 09:30', note: 'Tắm biển buổi sáng, gửi xe ~5.000đ' },
      { name: 'Bà Nà Hills & Cầu Vàng', time: '09:30 - 16:00', note: 'Vé cáp treo 900.000đ, mang áo khoác mỏng' },
      { name: 'Cầu Rồng & Chợ đêm Sơn Trà', time: '19:30 - 21:30', note: 'Thưởng thức Mì Quảng (~45.000đ) và ngắm cầu phun lửa' },
      { name: 'Danh thắng Ngũ Hành Sơn', time: '08:00 - 11:00', note: 'Vé tham quan 40.000đ, thăm động Huyền Không & làng đá Non Nước' },
      { name: 'Bán đảo Sơn Trà & Chùa Linh Ứng', time: '14:30 - 17:30', note: 'Ngắm tượng Phật Quan Âm cao 67m và toàn cảnh vịnh Đà Nẵng' },
      { name: 'Bánh tráng cuốn thịt heo Trần & Sông Hàn', time: '18:30 - 21:00', note: 'Ăn đặc sản 80.000đ - 150.000đ/phần, dạo Cầu Tình Yêu' },
      { name: 'Đèo Hải Vân & Làng chài Nam Ô', time: '07:30 - 11:30', note: 'Check-in Hải Vân Quan, thưởng thức gỏi cá Nam Ô' },
      { name: 'Công viên Châu Á (Asia Park) / Bảo tàng Chăm', time: '14:30 - 17:30', note: 'Tìm hiểu văn hóa Chăm Pa (vé bảo tàng 60.000đ)' },
      { name: 'Hải sản Bé Mặn & Biển Phạm Văn Đồng', time: '18:30 - 21:00', note: 'Thưởng thức hải sản tươi sống ven biển (250.000đ - 500.000đ/người)' },
      { name: 'Chợ Cồn Food Tour', time: '08:30 - 11:30', note: 'Thử bánh bèo, ram cuốn cải, kem bơ Cô Vân (~30.000đ)' },
      { name: 'Suối khoáng nóng Núi Thần Tài', time: '13:30 - 17:00', note: 'Tắm khoáng, công viên nước (vé từ 450.000đ)' },
      { name: 'Bún chả cá Nguyễn Chí Thanh & Cafe ven sông', time: '18:30 - 21:00', note: 'Đặc sản địa phương ~40.000đ/tô, ngắm Cầu Thuận Phước về đêm' }
    ]
  },
  'đà lạt': {
    label: 'Đà Lạt',
    activities: [
      { name: 'Đồi Chè Cầu Đất', time: '06:00 - 08:30', note: 'Săn mây sớm và thưởng thức cà phê đồi chè (~90.000đ)' },
      { name: 'Thác Datanla', time: '09:30 - 12:00', note: 'Vé vào cổng 50.000đ, trải nghiệm máng trượt Alpine Coaster 250.000đ' },
      { name: 'Hồ Xuân Hương & Chợ đêm Đà Lạt', time: '16:30 - 20:30', note: 'Dạo hồ, ăn bánh tráng nướng & uống sữa đậu nành nóng (~20.000đ)' },
      { name: 'Quảng trường Lâm Viên & Ga Đà Lạt', time: '08:00 - 11:00', note: 'Check-in nụ hoa Atiso khổng lồ và nhà ga cổ kính nhất Đông Dương' },
      { name: 'Thiền viện Trúc Lâm & Hồ Tuyền Lâm', time: '14:00 - 17:00', note: 'Chèo SUP hoặc ngắm rừng thông yên bình bên hồ Tuyền Lâm' },
      { name: 'Lẩu gà lá é Tao Ngộ', time: '18:30 - 20:30', note: 'Đặc sản ấm bụng buổi tối (~250.000đ/nồi cho 2-3 người)' },
      { name: 'Đỉnh Langbiang', time: '07:30 - 11:30', note: 'Vé 50.000đ, đi xe Jeep lên đỉnh Ra-đa ngắm toàn cảnh cao nguyên' },
      { name: 'Thung lũng Tình Yêu / Đồi Mộng Mơ', time: '14:00 - 17:00', note: 'Vườn hoa, cầu kính và không gian rừng thông thoáng mát' },
      { name: 'Bánh ướt lòng gà Trang & Cafe Túi Mơ To', time: '18:00 - 21:00', note: 'Thưởng thức món ngon nổi tiếng (50.000đ/tô) và ngắm thung lũng đèn' },
      { name: 'Vườn thú ZooDoo hoặc Puppy Farm', time: '08:00 - 11:30', note: 'Tham quan vườn hoa, vườn dâu công nghệ cao (vé ~100.000đ)' },
      { name: 'Dinh Bảo Đại (Dinh III) & Nhà thờ Con Gà', time: '14:00 - 17:00', note: 'Khám phá kiến trúc Pháp cổ giữa đồi thông Đà Lạt' },
      { name: 'Bánh mì xíu mại Hoàng Diệu & Chợ Âm Phủ', time: '18:30 - 21:00', note: 'Ăn tối nhẹ (~30.000đ) và mua đặc sản mứt, hồng treo gió' },
      { name: 'Đồi Thiên Phúc Đức & Rừng thông cô đơn', time: '06:00 - 09:00', note: 'Săn sương sớm bình minh và cắm trại nhẹ' },
      { name: 'Làng Cù Lần hoặc Ma Rừng Lữ Quán', time: '13:30 - 17:00', note: 'Khám phá ngôi làng nhỏ nằm lọt thỏm giữa rừng thông' },
      { name: 'Bò tơ / Nướng ngói Đà Lạt', time: '18:30 - 21:00', note: 'Thưởng thức đồ nướng ấm áp trong tiết trời se lạnh (~200.000đ/người)' },
      { name: 'Chùa Linh Phước (Chùa Ve Chai)', time: '08:00 - 11:00', note: 'Chiêm ngưỡng kiến trúc khảm sành sứ độc đáo tại Trại Mát' },
      { name: 'Vườn hoa Thành phố & Cafe Bình Minh Ơi', time: '14:00 - 17:00', note: 'Ngắm hàng trăm loài hoa đặc trưng xứ lạnh' },
      { name: 'Kem bơ Thanh Thảo & Dạo phố Hòa Bình', time: '18:30 - 20:30', note: 'Thưởng thức kem bơ sầu riêng (~30.000đ) trước khi kết thúc hành trình' }
    ]
  },
  'hà nội': {
    label: 'Hà Nội',
    activities: [
      { name: 'Hoàng thành Thăng Long & Văn Miếu', time: '08:00 - 11:30', note: 'Vé tham quan 30.000đ - 70.000đ' },
      { name: 'Phố Cổ & Cà phê Trứng Giảng', time: '14:00 - 17:00', note: 'Thưởng thức cà phê trứng ~40.000đ, dạo 36 phố phường' },
      { name: 'Hồ Hoàn Kiếm & Phố đi bộ', time: '18:30 - 21:30', note: 'Ăn bún chả & kem Tràng Tiền' },
      { name: 'Lăng Bác & Chùa Một Cột', time: '07:30 - 11:00', note: 'Viếng Lăng (mở sáng, mặc trang phục lịch sự) và Phủ Chủ tịch' },
      { name: 'Hồ Tây & Chùa Trấn Quốc', time: '15:00 - 17:30', note: 'Ngắm hoàng hôn Hồ Tây và ăn bánh tôm Hồ Tây' },
      { name: 'Phố ẩm thực Tống Duy Tân / Tạ Hiện', time: '18:30 - 21:30', note: 'Thưởng thức phở cuốn Ngũ Xã, bún thang & không khí phố đêm' },
      { name: 'Làng gốm Bát Tràng', time: '08:30 - 12:00', note: 'Trải nghiệm tự nặn gốm (~50.000đ) và thăm Bảo tàng Gốm' },
      { name: 'Nhà tù Hỏa Lò & Nhà thờ Lớn Hà Nội', time: '14:00 - 17:00', note: 'Vé Hỏa Lò 50.000đ, uống trà chanh Nhà thờ Lớn' },
      { name: 'Chả cá Lã Vọng & Cầu Long Biên', time: '18:30 - 21:00', note: 'Đặc sản Hà thành lâu đời (~180.000đ/suất)' }
    ]
  },
  'phú quốc': {
    label: 'Phú Quốc',
    activities: [
      { name: 'VinWonders / Grand World Phú Quốc', time: '09:00 - 15:00', note: 'Khám phá Bắc đảo, tham quan Grand World miễn phí' },
      { name: 'Thị trấn Hoàng Hôn & Cáp treo Hòn Thơm', time: '16:00 - 19:00', note: 'Ngắm hoàng hôn Nam đảo đẹp nhất lúc 17:30' },
      { name: 'Chợ đêm Dương Đông', time: '19:30 - 21:30', note: 'Thử bún quậy Kiến Xây & hải sản tươi sống' },
      { name: 'Tour 4 đảo Nam Phú Quốc (Hòn Móng Tay - Gầm Ghì)', time: '08:30 - 16:00', note: 'Lặn ngắm san hô, chụp ảnh flycam ~650.000đ/khách' },
      { name: 'Cầu Hôn (Kiss Bridge) & Show Kiss of the Sea', time: '17:00 - 21:00', note: 'Check-in biểu tượng Địa Trung Hải về đêm' },
      { name: 'Bãi Sao & Bãi Khem', time: '08:00 - 11:30', note: 'Bãi cát trắng mịn bậc nhất Phú Quốc, chèo kayak' },
      { name: 'Nhà tù Phú Quốc & Chùa Hộ Quốc', time: '14:00 - 17:00', note: 'Tham quan di tích lịch sử (miễn phí) và chùa hướng biển' },
      { name: 'Làng chài Rạch Vẹm (Mùa sao biển)', time: '08:30 - 13:00', note: 'Ăn ghẹ Hàm Ninh tươi ngon trên nhà bè nổi' },
      { name: 'Nhà thùng nước mắm & Vườn tiêu Khu Tượng', time: '14:30 - 17:30', note: 'Tìm hiểu quy trình ủ nước mắm truyền thống & mua đặc sản' }
    ]
  },
  'hội an': {
    label: 'Hội An',
    activities: [
      { name: 'Phố cổ Hội An & Chùa Cầu', time: '08:00 - 11:30', note: 'Vé tham quan 80.000đ (5 điểm di tích)' },
      { name: 'Rừng Dừa Bảy Mẫu Cẩm Thanh', time: '14:00 - 16:30', note: 'Trải nghiệm thuyền thúng 150.000đ - 200.000đ' },
      { name: 'Sông Hoài thả hoa đăng & Cao lầu', time: '18:30 - 21:00', note: 'Thử Cao lầu Bà Bé (~45.000đ) và nước Mót' },
      { name: 'Biển An Bàng & Cửa Đại', time: '07:30 - 10:30', note: 'Thư giãn bãi biển trong xanh, uống cafe bên bờ cát' },
      { name: 'Làng rau Trà Quế & Làng gốm Thanh Hà', time: '14:00 - 17:00', note: 'Đạp xe qua đồng lúa và tự tay làm gốm truyền thống' },
      { name: 'Cơm gà Bà Buội & Show Ký ức Hội An', time: '18:30 - 21:30', note: 'Đặc sản cơm gà ~55.000đ và thưởng thức thực cảnh ngoài trời' },
      { name: 'Cù Lao Chàm (Lặn ngắm san hô)', time: '08:00 - 15:00', note: 'Cano cao tốc từ bến Cửa Đại ~600.000đ/khách' },
      { name: 'Hội quán Phúc Kiến & Bảo tàng Văn hóa Dân gian', time: '15:30 - 17:30', note: 'Khám phá kiến trúc nhà cổ Tấn Ký, Phùng Hưng' },
      { name: 'Bánh mì Phượng / Madam Khánh & Chợ đêm Nguyễn Hoàng', time: '18:30 - 21:00', note: 'Mua đèn lồng lưu niệm và dạo phố cổ lên đèn' }
    ]
  },
  'huế': {
    label: 'Huế',
    activities: [
      { name: 'Đại Nội Huế (Hoàng Thành)', time: '07:30 - 11:00', note: 'Vé vào cổng 200.000đ/người lớn' },
      { name: 'Lăng Khải Định & Lăng Tự Đức', time: '14:00 - 16:30', note: 'Vé lẻ 150.000đ/lăng hoặc dùng vé combo' },
      { name: 'Chùa Thiên Mụ & Ca Huế Sông Hương', time: '18:00 - 20:30', note: 'Nghe Ca Huế trên thuyền rồng (~100.000đ) và ăn cơm hến' },
      { name: 'Lăng Minh Mạng & Làng hương Thủy Xuân', time: '08:00 - 11:30', note: 'Check-in bó hương rực rỡ sắc màu (miễn phí tham quan)' },
      { name: 'Đồi Vọng Cảnh & Cầu Gỗ Lim Sông Hương', time: '15:00 - 17:30', note: 'Ngắm hoàng hôn trên khúc sông Hương uốn lượn' },
      { name: 'Bún bò Huế Bà Tuyết & Chè Hẻm Hùng Vương', time: '18:30 - 21:00', note: 'Đặc sản cố đô (45.000đ/tô) và 20 món chè cung đình' },
      { name: 'Phá Tam Giang & Rừng ngập mặn Rú Chá', time: '07:30 - 12:00', note: 'Đi thuyền ngắm đầm phá lớn nhất Đông Nam Á, ăn hải sản đầm' },
      { name: 'Biển Thuận An hoặc Đồi Thiên An', time: '14:30 - 17:00', note: 'Không gian rừng thông tĩnh lặng cách trung tâm 10km' },
      { name: 'Bánh bèo - nậm - lọc Hàng Me & Phố Tây Huế', time: '18:30 - 21:00', note: 'Thưởng thức mâm bánh Huế truyền thống (~60.000đ)' }
    ]
  },
  'nha trang': {
    label: 'Nha Trang',
    activities: [
      { name: 'Tour 3 Đảo (Hòn Mun - Bãi Tranh)', time: '08:30 - 15:00', note: 'Cano + ăn trưa 550.000đ - 750.000đ/khách' },
      { name: 'Tháp Bà Ponagar & Tắm bùn I-Resort', time: '15:30 - 17:30', note: 'Vé Tháp Bà 30.000đ; Tắm bùn 250.000đ' },
      { name: 'Phố biển Trần Phú & Nem nướng Ninh Hòa', time: '18:30 - 21:00', note: 'Thử nem nướng Đặng Văn Quyên (~60.000đ/phần)' },
      { name: 'VinWonders Nha Trang (Đảo Hòn Tre)', time: '08:30 - 17:30', note: 'Cáp treo vượt biển, công viên nước & Tata Show buổi tối' },
      { name: 'Viện Hải dương học & Hòn Chồng', time: '08:00 - 11:30', note: 'Vé 40.000đ, ngắm bãi đá xếp chồng kỳ thú bên vịnh biển' },
      { name: 'Chùa Long Sơn & Nhà thờ Đá Nha Trang', time: '14:30 - 17:00', note: 'Tham quan miễn phí, ngắm toàn cảnh thành phố biển từ trên cao' },
      { name: 'Bún sứa - Bánh căn Mực & Chợ đêm Nha Trang', time: '18:30 - 21:00', note: 'Thưởng thức đặc sản biển tươi ngon (~50.000đ)' },
      { name: 'Đảo Điệp Sơn hoặc Vịnh Vĩnh Hy - Hang Rái', time: '07:30 - 16:00', note: 'Trải nghiệm con đường đi bộ giữa biển hoặc cung đường ven biển đẹp nhất' },
      { name: 'Hải sản Bờ Kè Tháp Bà', time: '18:30 - 21:00', note: 'Ốc, tôm hùm, cá nướng tươi sống giá bình dân' }
    ]
  },
  'sapa': {
    label: 'Sapa',
    activities: [
      { name: 'Đỉnh Fansipan Legend', time: '07:30 - 12:00', note: 'Cáp treo khứ hồi 800.000đ; mang áo ấm chống gió' },
      { name: 'Bản Cát Cát', time: '14:00 - 17:00', note: 'Vé vào cổng 150.000đ/người lớn' },
      { name: 'Chợ đêm Sapa & Lẩu cá tầm', time: '18:30 - 21:00', note: 'Thưởng thức lẩu cá tầm (~500.000đ/nồi) và đồ nướng' },
      { name: 'Thung lũng Mường Hoa & Bản Tả Van', time: '08:00 - 12:00', note: 'Trekking qua ruộng bậc thang và suối Mường Hoa tuyệt đẹp' },
      { name: 'Núi Hàm Rồng & Nhà thờ Đá Sapa', time: '14:30 - 17:30', note: 'Vé 70.000đ, ngắm toàn cảnh thị trấn mờ sương từ Sân Mây' },
      { name: 'Cầu kính Rồng Mây & Đèo Ô Quy Hồ', time: '08:00 - 11:30', note: 'Chinh phục một trong tứ đại đỉnh đèo Tây Bắc' },
      { name: 'Thác Bạc & Thác Tình Yêu', time: '14:00 - 16:30', note: 'Vé ~70.000đ, dạo rừng trúc mát lạnh' },
      { name: 'Thắng cố, Lợn bản nướng & Cơm lam', time: '18:30 - 21:00', note: 'Đặc sản vùng cao Tây Bắc ấm nồng bên bếp than' }
    ]
  },
  'hạ long': {
    label: 'Hạ Long',
    activities: [
      { name: 'Thăm Vịnh Hạ Long (Hang Sửng Sốt - Ti Tốp)', time: '08:00 - 14:00', note: 'Vé thắng cảnh 290.000đ + tàu ghép ~650.000đ' },
      { name: 'Bảo tàng Quảng Ninh', time: '15:00 - 17:00', note: 'Vé vào cổng 40.000đ/người lớn' },
      { name: 'Bãi Cháy & Chả mực giã tay', time: '18:30 - 21:00', note: 'Thử bánh cuốn chả mực Bà Ngân (~60.000đ/suất)' },
      { name: 'Công viên Sun World Hạ Long & Cáp treo Nữ Hoàng', time: '09:00 - 16:00', note: 'Trải nghiệm vòng quay Mặt Trời ngắm toàn cảnh vịnh' },
      { name: 'Chợ Hải sản Hòn Gai & Núi Bài Thơ', time: '08:00 - 11:30', note: 'Mua sam, bề bề, sá sùng và ngắm biển buổi sáng' },
      { name: 'Phố cổ Bãi Cháy & Sữa chua trân châu Hạ Long', time: '18:30 - 21:00', note: 'Dạo phố đêm và thưởng thức món tráng miệng nổi tiếng (~30.000đ)' }
    ]
  },
  'hồ chí minh': {
    label: 'TP. Hồ Chí Minh',
    activities: [
      { name: 'Dinh Độc Lập & Bảo tàng Chứng tích', time: '08:00 - 11:30', note: 'Vé vào cổng 40.000đ/điểm' },
      { name: 'Bưu điện Trung tâm & Đường sách Q1', time: '14:00 - 16:30', note: 'Tham quan miễn phí, uống cà phê bệt' },
      { name: 'Xe buýt 2 tầng & Phố đi bộ Nguyễn Huệ', time: '18:30 - 21:30', note: 'Thử cơm tấm sườn bì chả (~70.000đ)' },
      { name: 'Chợ Bến Thành & Bảo tàng Mỹ thuật TP.HCM', time: '08:30 - 11:30', note: 'Khám phá kiến trúc Đông Dương cổ kính giữa trung tâm Quận 1' },
      { name: 'Landmark 81 & Công viên Bờ sông Sài Gòn', time: '15:00 - 18:00', note: 'Ngắm hoàng hôn trên sông Sài Gòn' },
      { name: 'Phố ẩm thực Hồ Thị Kỷ / Bến Bạch Đằng', time: '18:30 - 21:30', note: 'Food tour ẩm thực đường phố và đi Waterbus ngắm thành phố' },
      { name: 'Địa đạo Củ Chi (Nửa ngày)', time: '07:30 - 12:30', note: 'Khám phá hệ thống địa đạo lịch sử (~125.000đ vé tham quan)' },
      { name: 'Chùa Ngọc Hoàng & Chợ Lớn (Quận 5)', time: '14:30 - 17:30', note: 'Khám phá văn hóa người Hoa & thưởng thức dimsum, sủi cảo' },
      { name: 'Hủ tiếu Nam Vang & Phố Tây Bùi Viện', time: '19:00 - 21:30', note: 'Trải nghiệm Sài Gòn sôi động về đêm' }
    ]
  },
  'ninh bình': {
    label: 'Ninh Bình',
    activities: [
      { name: 'Quần thể Danh thắng Tràng An', time: '07:30 - 11:00', note: 'Vé đò 250.000đ/người lớn (chèo đò ~3 tiếng)' },
      { name: 'Hang Múa (Ngọa Long Sơn)', time: '15:00 - 17:30', note: 'Vé vào cổng 100.000đ, leo 486 bậc ngắm Tam Cốc' },
      { name: 'Đặc sản Cơm cháy & Dê núi Hoa Lư', time: '18:30 - 20:30', note: 'Thưởng thức thịt dê núi (~250.000đ/người)' },
      { name: 'Cố đô Hoa Lư & Tam Cốc - Bích Động', time: '08:00 - 12:00', note: 'Thăm đền Vua Đinh - Vua Lê và đi đò xuyên hang Tam Cốc' },
      { name: 'Chùa Bái Đính', time: '14:00 - 17:00', note: 'Quần thể chùa lớn nhất Đông Nam Á (xe điện 100.000đ)' },
      { name: 'Phố cổ Hoa Lư (Về đêm)', time: '18:30 - 21:00', note: 'Ngắm tháp Tứ Ân lung linh và ăn miến lươn Ninh Bình' },
      { name: 'Vườn quốc gia Cúc Phương hoặc Đầm Vân Long', time: '08:00 - 14:30', note: 'Đi thuyền khu bảo tồn đất ngập nước ngắm núi đá vôi' },
      { name: 'Tuyệt Tình Cốc (Động Am Tiên)', time: '15:00 - 17:00', note: 'Hồ nước xanh ngọc bích bao quanh bởi vách núi dựng đứng' },
      { name: 'Ốc núi Ninh Bình & Nem Yên Mạc', time: '18:30 - 20:30', note: 'Đặc sản dân dã đặc trưng vùng cố đô' }
    ]
  },
  'cần thơ': {
    label: 'Cần Thơ',
    activities: [
      { name: 'Chợ nổi Cái Răng', time: '05:30 - 08:00', note: 'Tàu ghép ~100.000đ/người, ăn hủ tiếu trên ghe' },
      { name: 'Nhà cổ Bình Thủy & Cồn Sơn', time: '09:30 - 14:30', note: 'Vé Nhà cổ 20.000đ, xem cá lóc bay Cồn Sơn' },
      { name: 'Bến Ninh Kiều & Vịt nấu chao', time: '18:00 - 20:30', note: 'Dạo cầu đi bộ và ăn vịt nấu chao Thành Giao' },
      { name: 'Làng du lịch Mỹ Khánh & Thiền viện Trúc Lâm Phương Nam', time: '08:00 - 12:00', note: 'Trải nghiệm tát mương bắt cá và tham quan vườn trái cây' },
      { name: 'Lò hủ tiếu truyền thống Chín Của & Vườn Cacao Mười Cương', time: '14:00 - 16:30', note: 'Tìm hiểu nghề làm hủ tiếu sợi thủ công miền Tây' },
      { name: 'Chợ đêm Tây Đô & Bánh xèo Mười Xiềm', time: '18:30 - 21:00', note: 'Thưởng thức bánh xèo củ hủ dừa và lẩu mắm miền Tây' }
    ]
  }
};

const LANDMARK_DESTINATION_RULES = [
  { label: 'Đà Nẵng', keywords: ['da nang', 'danang', 'ba na', 'cau vang', 'golden bridge', 'my khe', 'cau rong', 'dragon bridge', 'son tra', 'ngu hanh son', 'linh ung', 'hai van', 'song han', 'han river', 'asia park'] },
  { label: 'Đà Lạt', keywords: ['da lat', 'dalat', 'xuan huong', 'datanla', 'cau dat', 'lam dong', 'langbiang', 'tuyen lam', 'truc lam', 'lam vien', 'ga da lat', 'linh phuoc', 'cu lan', 'dinh bao dai'] },
  { label: 'Hà Nội', keywords: ['ha noi', 'hanoi', 'hoan kiem', 'van mieu', 'pho co ha noi', 'thang long', 'ho tay', 'lang bac', 'ba dinh', 'mot cot', 'tran quoc', 'bat trang', 'hoa lo', 'long bien', 'ta hien'] },
  { label: 'Phú Quốc', keywords: ['phu quoc', 'phuquoc', 'hon thom', 'bai sao', 'bai khem', 'duong dong', 'grand world', 'vinwonders phu quoc', 'cau hon', 'kiss bridge', 'hoang hon', 'sunset town', 'rach vem', 'ham ninh', 'an thoi'] },
  { label: 'Hội An', keywords: ['hoi an', 'hoian', 'chua cau', 'bay mau', 'cao lau', 'pho co hoi an', 'song hoai', 'hoai river', 'an bang', 'cua dai', 'tra que', 'cu lao cham', 'thanh ha', 'tan ky', 'phuc kien'] },
  { label: 'Huế', keywords: ['hue', 'dai noi', 'khai dinh', 'thien mu', 'song huong', 'tu duc', 'minh mang', 'thuy xuan', 'vong canh', 'tam giang', 'ru cha', 'thuan an', 'truong tien', 'hoang thanh'] },
  { label: 'Nha Trang', keywords: ['nha trang', 'nhatrang', 'ponagar', 'hon mun', 'hon tre', 'tran phu', 'vinpearl', 'vinwonders nha trang', 'hon chong', 'long son', 'i-resort', 'diep son', 'vinh hy', 'hang rai', 'cam ranh'] },
  { label: 'Sapa', keywords: ['sapa', 'sa pa', 'fansipan', 'cat cat', 'o quy ho', 'lao cai', 'muong hoa', 'ta van', 'ham rong', 'thac bac', 'rong may'] },
  { label: 'Hạ Long', keywords: ['ha long', 'halong', 'tuan chau', 'sung sot', 'ti top', 'quang ninh', 'bai chay', 'bai tho', 'hon gai', 'cat ba', 'lan ha'] },
  { label: 'TP. Hồ Chí Minh', keywords: ['ho chi minh', 'tphcm', 'tp.hcm', 'hcm', 'sai gon', 'saigon', 'ben thanh', 'dinh doc lap', 'nguyen hue', 'landmark 81', 'bitexco', 'cu chi', 'nha tho duc ba', 'cho lon', 'bach dang', 'bui vien'] },
  { label: 'Ninh Bình', keywords: ['ninh binh', 'ninhbinh', 'trang an', 'hang mua', 'bai dinh', 'tam coc', 'hoa lu', 'bich dong', 'van long', 'cuc phuong', 'am tien', 'tuyet tinh coc'] },
  { label: 'Cần Thơ', keywords: ['can tho', 'cantho', 'cai rang', 'cho noi', 'ninh kieu', 'binh thuy', 'con son', 'my khanh', 'phong dien', 'tay do'] }
];

const LABEL_DESTINATION_RULES = [
  {
    label: 'Đà Nẵng',
    strong: ['dragon', 'suspension bridge', 'cable car', 'ferris wheel', 'amusement park', 'hand', 'sculpture'],
    support: ['bridge', 'statue', 'fire', 'coast', 'cityscape']
  },
  {
    label: 'Đà Lạt',
    strong: ['waterfall', 'pine', 'flower', 'flower garden', 'blossom', 'tea', 'plantation', 'conifer', 'hydrangea', 'greenhouse'],
    support: ['forest', 'lake', 'hill', 'garden', 'mist', 'fog', 'park', 'botanical']
  },
  {
    label: 'Sapa',
    strong: ['terrace', 'rice field', 'paddy', 'mountain peak', 'summit', 'hiking', 'highland', 'valley'],
    support: ['mountain', 'mountain range', 'cloud', 'fog', 'mist', 'slope', 'trail', 'village']
  },
  {
    label: 'Hạ Long',
    strong: ['bay', 'fjord', 'lagoon', 'cruise', 'cruise ship', 'limestone', 'islet', 'archipelago'],
    support: ['cliff', 'island', 'boat', 'rock', 'kayak']
  },
  {
    label: 'Nha Trang',
    strong: ['coral', 'coral reef', 'snorkeling', 'scuba', 'diving', 'surf', 'shoreline', 'beachfront'],
    support: ['beach', 'sea', 'ocean', 'coast', 'sand', 'island', 'waterfront', 'wave']
  },
  {
    label: 'Phú Quốc',
    strong: ['sunset', 'sunrise', 'palm tree', 'coconut', 'tropical', 'resort', 'hammock', 'starfish', 'pier'],
    support: ['beach', 'ocean', 'island', 'sand', 'pool', 'sun']
  },
  {
    label: 'Hội An',
    strong: ['lantern', 'paper lantern', 'old town', 'alley', 'sampan', 'basket boat', 'roof tile'],
    support: ['historic', 'river', 'boat', 'yellow', 'architecture', 'night', 'market', 'canal']
  },
  {
    label: 'Huế',
    strong: ['palace', 'citadel', 'fortress', 'mausoleum', 'tomb', 'imperial', 'monastery', 'archway'],
    support: ['temple', 'pagoda', 'shrine', 'castle', 'monument', 'historic', 'architecture', 'heritage', 'gate']
  },
  {
    label: 'Ninh Bình',
    strong: ['cave', 'grotto', 'canyon', 'gorge', 'karst', 'rowboat', 'staircase'],
    support: ['river', 'cliff', 'mountain', 'rock', 'boat', 'valley', 'pagoda', 'pond']
  },
  {
    label: 'Cần Thơ',
    strong: ['floating market', 'fruit', 'produce', 'market', 'orchard', 'mango', 'pineapple', 'canal'],
    support: ['river', 'boat', 'canoe', 'waterway', 'harbor', 'vendor', 'food']
  },
  {
    label: 'Hà Nội',
    strong: ['flag', 'train', 'railway', 'bicycle', 'coffee', 'cafe'],
    support: ['pagoda', 'temple', 'lake', 'street', 'historic', 'pedestrian', 'tree']
  },
  {
    label: 'TP. Hồ Chí Minh',
    strong: ['skyscraper', 'metropolis', 'high rise', 'downtown', 'office building', 'tower', 'skyline', 'cathedral'],
    support: ['city', 'urban', 'building', 'road', 'traffic', 'nightlife', 'neon', 'street']
  }
];

function normalizeViText(text = '') {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

function matchDestinationFromText(text = '') {
  const norm = normalizeViText(text);
  if (!norm) return null;
  for (const rule of LANDMARK_DESTINATION_RULES) {
    if (rule.keywords.some((kw) => norm.includes(kw))) {
      return rule.label;
    }
  }
  return null;
}

export function inferDestinationFromSignals({ prompt = '', detectedTexts = [], detectedLabels = [] } = {}) {
  // 1. Highest priority: text recognized inside the uploaded photo via Rekognition DetectText
  if (Array.isArray(detectedTexts) && detectedTexts.length > 0) {
    const joinedText = detectedTexts.join(' ');
    const fromImageText = matchDestinationFromText(joinedText);
    if (fromImageText) return fromImageText;
  }

  // 2. Second priority: explicit destination in user prompt
  const fromPrompt = matchDestinationFromText(prompt);
  if (fromPrompt) return fromPrompt;

  const quotedMatch = String(prompt || '').match(/tại\s+"([^"]+)"/i);
  if (quotedMatch?.[1]) return quotedMatch[1].trim();

  // 3. Third priority: weighted scene/object scoring from Rekognition DetectLabels
  if (Array.isArray(detectedLabels) && detectedLabels.length > 0) {
    const normLabels = detectedLabels.map((l) => normalizeViText(l));
    let bestLabel = null;
    let bestScore = 0;

    for (const rule of LABEL_DESTINATION_RULES) {
      let score = 0;
      for (const kw of rule.strong || []) {
        if (normLabels.some((lbl) => lbl === kw || lbl.includes(kw))) {
          score += 3;
        }
      }
      for (const kw of rule.support || []) {
        if (normLabels.some((lbl) => lbl === kw || lbl.includes(kw))) {
          score += 1;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestLabel = rule.label;
      }
    }

    if (bestLabel && bestScore > 0) {
      return bestLabel;
    }
  }

  return 'Đà Lạt';
}

const IGNORED_META_LABELS = new Set([
  'dia chi', 'gio mo cua', 'phi tham quan', 'gia ve', 'gia ve vao cong',
  'gia ve cap treo khu hoi', 'thoi gian tham quan', 'luu y', 'gio san may dep nhat',
  'phun lua nuoc', 'khu vuc', 'homestay'
]);

function parseRagActivities(ragText = '') {
  const raw = String(ragText || '');
  if (!raw || raw.startsWith('Dựa trên cẩm nang du lịch TravelShare:')) {
    return [];
  }

  const lines = raw.split(/\r?\n/);
  const activities = [];
  let currentSection = '';
  let currentHeading = null;
  let headingNotes = [];

  const flushHeading = () => {
    if (currentHeading) {
      activities.push({
        name: currentHeading,
        note: headingNotes.slice(0, 3).join(' • ') || `Địa điểm nổi bật trong cẩm nang TravelShare`
      });
    }
    currentHeading = null;
    headingNotes = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('## ')) {
      flushHeading();
      currentSection = normalizeViText(line.replace(/^##\s+/, ''));
      continue;
    }

    if (line.startsWith('### ')) {
      flushHeading();
      currentHeading = line.replace(/^###\s+/, '').trim();
      continue;
    }

    if (line.startsWith('- ')) {
      const cleaned = line.replace(/^- /, '').replace(/\*\*/g, '').trim();
      if (currentHeading) {
        headingNotes.push(cleaned);
        continue;
      }

      // Only parse direct food/place bullets outside metadata sections, and ignore HH:MM colons
      const colonIdx = cleaned.indexOf(':');
      if (colonIdx > 2 && colonIdx < 70 && cleaned[colonIdx + 1] === ' ') {
        const name = cleaned.slice(0, colonIdx).trim();
        const note = cleaned.slice(colonIdx + 1).trim();
        if (name && note && !IGNORED_META_LABELS.has(normalizeViText(name))) {
          activities.push({
            name: currentSection.includes('am thuc') ? `Thưởng thức ${name}` : name,
            note
          });
        }
      }
    }
  }
  flushHeading();
  return activities;
}

async function fetchOptimizedDbPlaces(destination, maxPlaces = 9, deps = {}) {
  let rawPlaces = Array.isArray(deps.places) ? deps.places : [];

  if (rawPlaces.length === 0 && mongoose.connection.readyState === 1) {
    try {
      const escaped = String(destination || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      rawPlaces = await Place.find({
        $or: [{ province: regex }, { name: regex }, { address: regex }]
      })
        .sort({ avg_rating: -1, view_count: -1 })
        .limit(maxPlaces)
        .lean();
    } catch (err) {
      console.warn('[AWS Trip Builder] Place lookup skipped:', err.message);
    }
  }

  if (rawPlaces.length < 2) {
    return { places: rawPlaces, routeOptimized: false };
  }

  const withCoords = rawPlaces.filter(
    (p) => Number.isFinite(Number(p.latitude)) && Number.isFinite(Number(p.longitude))
  );
  if (withCoords.length < 2) {
    return { places: rawPlaces, routeOptimized: false };
  }

  try {
    const waypoints = withCoords.slice(0, 8).map((p) => ({
      name: p.name,
      lat: Number(p.latitude),
      lng: Number(p.longitude),
      _place: p
    }));
    const matrixFn = deps.calculateRouteMatrix || calculateRouteMatrix;
    const matrixRes = await matrixFn(waypoints, 'Car');
    const optimized = optimizeWaypointOrder(matrixRes.waypoints, matrixRes.routeMatrix);
    const orderedPlaces = (optimized.optimizedWaypoints || []).map((wp) => wp._place).filter(Boolean);
    return {
      places: orderedPlaces.length > 0 ? orderedPlaces : rawPlaces,
      routeOptimized: true
    };
  } catch (err) {
    console.warn('[AWS Trip Builder] Location route optimization skipped:', err.message);
    return { places: rawPlaces, routeOptimized: false };
  }
}

export function buildAwsNativeTripJson({
  prompt = '',
  destination,
  duration,
  ragText = '',
  places = [],
  detectedLabels = [],
  detectedTexts = [],
  isVision = false,
  routeOptimized = false
} = {}) {
  const resolvedDest = destination || inferDestinationFromSignals({ prompt, detectedTexts, detectedLabels });
  const resolvedDuration = duration || detectDurationFromPrompt(prompt);
  const timeSlots = ['08:00 - 11:00', '14:00 - 17:00', '18:30 - 21:00'];

  const presetKey = Object.keys(DESTINATION_MOCK_PRESETS).find(
    (k) => normalizeViText(k) === normalizeViText(resolvedDest) || normalizeViText(DESTINATION_MOCK_PRESETS[k].label) === normalizeViText(resolvedDest)
  );
  const presetActivities = presetKey ? DESTINATION_MOCK_PRESETS[presetKey].activities : [];

  const normDest = normalizeViText(resolvedDest);
  const dbActivities = (places || [])
    .filter((p) => p?.name && normalizeViText(p.name) !== normDest)
    .map((p) => ({
      name: p.name,
      note: p.description
        ? String(p.description).slice(0, 140)
        : p.address
          ? `Địa chỉ: ${p.address}`
          : `Địa điểm nổi bật tại ${resolvedDest} (đã tối ưu tuyến đường)`
    }));

  const ragActivities = parseRagActivities(ragText);

  const fallbackGenericPool = [
    { name: `Tham quan danh thắng nổi bật tại ${resolvedDest}`, time: '08:00 - 11:00', note: `Khám phá điểm check-in mang dấu ấn văn hóa và thiên nhiên tại ${resolvedDest}` },
    { name: `Khám phá quán cà phê & góc ngắm cảnh ${resolvedDest}`, time: '14:00 - 17:00', note: `Thư giãn buổi chiều và chụp ảnh check-in tại khu vực trung tâm` },
    { name: `Food tour đặc sản địa phương ${resolvedDest}`, time: '18:30 - 21:00', note: `Thưởng thức các món ăn truyền thống nổi tiếng của vùng đất ${resolvedDest}` },
    { name: `Dạo chợ sáng & trải nghiệm đời sống bản địa ${resolvedDest}`, time: '07:30 - 10:30', note: `Hòa mình vào nhịp sống buổi sáng và thưởng thức điểm tâm địa phương` },
    { name: `Tham quan làng nghề / khu sinh thái lân cận ${resolvedDest}`, time: '14:00 - 17:00', note: `Tìm hiểu văn hóa thủ công hoặc cảnh quan thiên nhiên vùng ven` },
    { name: `Dạo phố đêm & mua đặc sản quà tặng ${resolvedDest}`, time: '18:30 - 21:00', note: `Mua đặc sản địa phương làm quà cho người thân, bạn bè` }
  ];

  // Merge unique activities: MongoDB places -> S3 RAG -> rich city presets -> varied local discoveries
  const merged = [];
  const seenNames = new Set();
  for (const item of [...dbActivities, ...ragActivities, ...presetActivities, ...fallbackGenericPool]) {
    const key = normalizeViText(item.name);
    if (!key || seenNames.has(key)) continue;
    seenNames.add(key);
    merged.push(item);
  }

  const dayThemes = [
    `Ngày 1: Làm quen & Điểm nhấn nổi bật ${resolvedDest}`,
    `Ngày 2: Thiên nhiên & Cảnh đẹp ${resolvedDest}`,
    `Ngày 3: Văn hóa bản địa & Check-in ${resolvedDest}`,
    `Ngày 4: Khám phá mở rộng & Ẩm thực ${resolvedDest}`,
    `Ngày 5: Trải nghiệm thư giãn tại ${resolvedDest}`,
    `Ngày 6: Góc bình yên & Chợ địa phương ${resolvedDest}`,
    `Ngày 7: Tổng kết & Mua đặc sản ${resolvedDest}`
  ];

  let cursor = 0;
  const days = Array.from({ length: resolvedDuration }, (_, dayIdx) => {
    const dayNum = dayIdx + 1;
    const dayActs = [0, 1, 2].map((slotIdx) => {
      const act = cursor < merged.length
        ? merged[cursor]
        : {
            name: `${merged[cursor % merged.length].name} (Trải nghiệm mở rộng)`,
            time: timeSlots[slotIdx],
            note: merged[cursor % merged.length].note
          };
      cursor += 1;
      return {
        name: act.name,
        time: act.time || timeSlots[slotIdx],
        note: act.note || `Khám phá ${act.name} tại ${resolvedDest}`
      };
    });

    return {
      day_number: dayNum,
      title: dayThemes[dayIdx] || `Ngày ${dayNum}: Khám phá ${resolvedDest}`,
      activities: dayActs
    };
  });

  const labelSummary = detectedLabels.length > 0
    ? ` Nhận diện từ ảnh (Amazon Rekognition): ${detectedLabels.slice(0, 4).join(', ')}.`
    : '';
  const routeNote = routeOptimized
    ? ' Lộ trình đã được sắp xếp tối ưu bằng Amazon Location Routes v2.'
    : '';

  return JSON.stringify({
    title: isVision
      ? `Hành trình ${resolvedDest} ${resolvedDuration}N${Math.max(1, resolvedDuration - 1)}Đ từ ảnh (AWS AI)`
      : `Khám phá ${resolvedDest} ${resolvedDuration} ngày (TravelShare AWS)`,
    description: `Lịch trình thực tế tại ${resolvedDest} kết hợp cẩm nang du lịch Amazon S3 RAG và dữ liệu địa điểm TravelShare.${labelSummary}${routeNote}`,
    detected_location: resolvedDest,
    detected_labels: detectedLabels.slice(0, 6),
    detected_texts: detectedTexts.slice(0, 6),
    route_optimized: routeOptimized,
    provider: isVision ? 'aws-rekognition-location-s3' : 'aws-s3-location',
    days
  });
}

function detectDestinationFromPrompt(prompt = '') {
  const lower = prompt.toLowerCase();
  for (const [key, preset] of Object.entries(DESTINATION_MOCK_PRESETS)) {
    if (lower.includes(key)) {
      return preset.label;
    }
  }
  const match = prompt.match(/tại\s+"([^"]+)"/i);
  return match?.[1] || 'Đà Lạt';
}

function detectDurationFromPrompt(prompt = '') {
  const match = prompt.match(/(\d+)\s*ngày/i);
  const parsed = match ? parseInt(match[1], 10) : 3;
  return Math.min(7, Math.max(1, Number.isNaN(parsed) ? 3 : parsed));
}

function buildMockTripJson(prompt = '', isVision = false) {
  const destination = detectDestinationFromPrompt(prompt);
  const duration = detectDurationFromPrompt(prompt);
  const key = destination.toLowerCase();
  const baseActivities = (DESTINATION_MOCK_PRESETS[key] || DESTINATION_MOCK_PRESETS['đà lạt']).activities;

  const days = Array.from({ length: duration }, (_, idx) => {
    const dayNum = idx + 1;
    const rotated = [
      baseActivities[idx % baseActivities.length],
      baseActivities[(idx + 1) % baseActivities.length],
      baseActivities[(idx + 2) % baseActivities.length]
    ];

    return {
      day_number: dayNum,
      title: `Ngày ${dayNum}: Khám phá ${destination}`,
      activities: rotated.map((act, aIdx) => ({
        name: aIdx === 0 && dayNum > 1 ? `${act.name} (Góc mới)` : act.name,
        time: act.time,
        note: act.note
      }))
    };
  });

  return JSON.stringify({
    title: isVision
      ? `[Bedrock Vision Mock] Hành trình ${destination} ${duration}N${Math.max(1, duration - 1)}Đ từ ảnh`
      : `[Bedrock Mock] Khám phá ${destination} ${duration} ngày`,
    description: `Lịch trình thông minh được thiết kế kết hợp dữ liệu cẩm nang RAG TravelShare cho ${destination}.`,
    detected_location: destination,
    days
  });
}

function extractAnthropicText(responseBody) {
  const decoded = JSON.parse(new TextDecoder().decode(responseBody));
  return decoded?.content?.[0]?.text || '';
}

const POSITIVE_KEYWORDS = [
  'đẹp', 'tuyệt', 'tuyệt vời', 'ngon', 'thích', 'hài lòng', 'sạch', 'sạch sẽ',
  'rẻ', 'hợp lý', 'nhiệt tình', 'thân thiện', 'xuất sắc', 'ấn tượng', 'đáng đi',
  'mát mẻ', 'chill', 'yên bình', 'tốt', 'ok', 'great', 'amazing', 'love', 'good', 'clean'
];

const NEGATIVE_KEYWORDS = [
  'tệ', 'đắt', 'mắc', 'bẩn', 'dơ', 'chán', 'đông', 'chen chúc', 'ồn', 'chậm',
  'thất vọng', 'dở', 'kẹt xe', 'nóng', 'khó chịu', 'chặt chém', 'hư', 'bad', 'worst', 'dirty', 'expensive'
];

function buildMockSentimentAnalysis(reviews = [], { postTitle = '' } = {}) {
  let posHits = 0;
  let negHits = 0;
  const detectedPros = [];
  const detectedCons = [];

  for (const review of reviews) {
    const lower = String(review || '').toLowerCase();
    const hasPos = POSITIVE_KEYWORDS.some((kw) => lower.includes(kw));
    const hasNeg = NEGATIVE_KEYWORDS.some((kw) => lower.includes(kw));

    if (hasPos) {
      posHits += 1;
      if (detectedPros.length < 3) {
        detectedPros.push(review.trim().slice(0, 90));
      }
    }
    if (hasNeg) {
      negHits += 1;
      if (detectedCons.length < 3) {
        detectedCons.push(review.trim().slice(0, 90));
      }
    }
  }

  let positivePercentage = 75;
  if (posHits + negHits > 0) {
    positivePercentage = Math.round((posHits / (posHits + negHits)) * 100);
  }

  let sentiment = 'NEUTRAL';
  if (positivePercentage >= 70) sentiment = 'POSITIVE';
  else if (positivePercentage <= 35 && negHits > 0) sentiment = 'NEGATIVE';
  else if (posHits > 0 && negHits > 0) sentiment = 'MIXED';

  const pros = detectedPros.length > 0
    ? detectedPros
    : ['Cảnh quan và không gian trải nghiệm được đánh giá tích cực', 'Phù hợp cho chuyến đi khám phá cùng bạn bè và gia đình'];

  const cons = detectedCons.length > 0
    ? detectedCons
    : negHits === 0 && sentiment === 'POSITIVE'
      ? ['Có thể đông khách vào dịp cuối tuần hoặc mùa cao điểm']
      : ['Một số trải nghiệm dịch vụ cần được chuẩn bị trước khi đi'];

  const subject = postTitle ? `"${postTitle}"` : 'địa điểm này';
  const summary = sentiment === 'POSITIVE'
    ? `Đa số bình luận (${positivePercentage}%) đánh giá tích cực về ${subject}, nổi bật ở trải nghiệm thực tế và không gian.`
    : sentiment === 'NEGATIVE'
      ? `Phần lớn phản hồi (${100 - positivePercentage}% chưa hài lòng) lưu ý cần cân nhắc kỹ chi phí và chất lượng dịch vụ tại ${subject}.`
      : `Cộng đồng có đánh giá đa chiều về ${subject} (${positivePercentage}% tích cực), khen trải nghiệm chính nhưng góp ý một vài điểm cần lưu ý.`;

  return {
    sentiment,
    positivePercentage,
    pros,
    cons,
    summary,
    commentCount: reviews.length,
    analyzedAt: new Date().toISOString(),
    isMock: true
  };
}

function parseSentimentJson(rawText, reviewCount) {
  const cleaned = String(rawText || '').replace(/```json/gi, '').replace(/```/g, '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  const parsed = JSON.parse(match ? match[0] : cleaned);

  const allowedSentiments = new Set(['POSITIVE', 'NEGATIVE', 'MIXED', 'NEUTRAL']);
  const sentiment = allowedSentiments.has(String(parsed.sentiment).toUpperCase())
    ? String(parsed.sentiment).toUpperCase()
    : 'MIXED';
  const pctNum = Number(parsed.positivePercentage);
  const positivePercentage = Number.isFinite(pctNum)
    ? Math.min(100, Math.max(0, Math.round(pctNum)))
    : 50;

  return {
    sentiment,
    positivePercentage,
    pros: Array.isArray(parsed.pros) ? parsed.pros.map(String).filter(Boolean).slice(0, 5) : [],
    cons: Array.isArray(parsed.cons) ? parsed.cons.map(String).filter(Boolean).slice(0, 5) : [],
    summary: String(parsed.summary || '').trim(),
    commentCount: reviewCount,
    analyzedAt: new Date().toISOString(),
    isMock: false
  };
}

/**
 * Analyze community review comments using Amazon Comprehend + Amazon Translate (vi <-> en)
 * when AWS is enabled (replacing Bedrock due to account daily token limits),
 * or smart keyword mock locally.
 */
export async function analyzeReviewsSentiment(reviews = [], context = {}, deps = {}) {
  const cleanReviews = (Array.isArray(reviews) ? reviews : [])
    .map((r) => (typeof r === 'string' ? r.trim() : String(r?.content || '').trim()))
    .filter(Boolean)
    .slice(0, 40);

  if (cleanReviews.length === 0) {
    throw new Error('Không có bình luận hợp lệ để phân tích cảm xúc');
  }

  if (!isAWSEnabled() && !deps.comprehendClient) {
    console.info(`[Comprehend Sentiment Mock] Analyzing ${cleanReviews.length} comments`);
    return buildMockSentimentAnalysis(cleanReviews, context);
  }

  // Primary AWS-native engine: Amazon Translate + Amazon Comprehend
  if (awsConfig.aiProvider !== 'bedrock' || deps.comprehendClient) {
    return await analyzeReviewsWithComprehend(cleanReviews, context, deps);
  }

  // Optional Bedrock path if explicitly forced via AI_PROVIDER=bedrock (with Comprehend fallback)
  try {
    const aggregated = cleanReviews
      .map((content, idx) => `[${idx + 1}] ${content.slice(0, 300)}`)
      .join('\n');

    const prompt = `Bạn là chuyên gia phân tích trải nghiệm du lịch của TravelShare.
${context.postTitle ? `Bài viết: "${context.postTitle}"` : ''}
Dưới đây là các đánh giá từ cộng đồng du khách:
"""
${aggregated}
"""

Phân tích và trả về DUY NHẤT JSON hợp lệ:
{
  "sentiment": "POSITIVE" | "NEGATIVE" | "MIXED" | "NEUTRAL",
  "positivePercentage": <số nguyên 0-100>,
  "pros": ["<Ưu điểm 1>", "<Ưu điểm 2>"],
  "cons": ["<Nhược điểm 1>", "<Nhược điểm 2>"],
  "summary": "<Tóm tắt ngắn gọn 1-2 câu bằng tiếng Việt>"
}`;

    const rawText = await invokeBedrockText(prompt, {
      maxTokens: 900,
      modelId: awsConfig.bedrockJsonModelId || awsConfig.bedrockModelId
    });
    return parseSentimentJson(rawText, cleanReviews.length);
  } catch (err) {
    console.warn('[AI Sentiment] Bedrock failed, falling back to Amazon Comprehend:', err.message);
    return await analyzeReviewsWithComprehend(cleanReviews, context, deps);
  }
}

/**
 * Generate structured trip itinerary JSON using AWS-native pipeline
 * (Amazon S3 RAG + MongoDB Places + Amazon Location Routes v2),
 * or Bedrock if AI_PROVIDER=bedrock, or deterministic mock locally.
 */
export async function invokeBedrockText(
  prompt,
  { maxTokens = 1500, modelId = awsConfig.bedrockModelId, destination, duration, ragText = '', deps = {} } = {}
) {
  if (!isAWSEnabled() && !deps.forceAwsNative) {
    console.info('[Bedrock Mock] Returning dynamic mock text response');
    return buildMockTripJson(prompt, false);
  }

  if (awsConfig.aiProvider === 'bedrock' && !deps.forceAwsNative) {
    try {
      const startedAt = Date.now();
      const client = new BedrockRuntimeClient({ region: awsConfig.region });
      const command = new InvokeModelCommand({
        modelId,
        contentType: 'application/json',
        body: JSON.stringify({
          anthropic_version: 'bedrock-2023-05-31',
          max_tokens: maxTokens,
          messages: [{ role: 'user', content: prompt }]
        })
      });

      const response = await client.send(command);
      publishMetric({
        namespace: 'TravelShare/AI',
        metricName: 'BedrockInvokeLatencyMs',
        value: Date.now() - startedAt,
        unit: 'Milliseconds'
      });
      return extractAnthropicText(response.body);
    } catch (err) {
      console.warn('[AWS AI] Bedrock invoke failed, falling back to AWS S3 RAG + Location builder:', err.message);
    }
  }

  const startedAt = Date.now();
  const resolvedDest = destination || inferDestinationFromSignals({ prompt });
  const resolvedDuration = duration || detectDurationFromPrompt(prompt);
  let resolvedRag = ragText;
  if (!resolvedRag) {
    try {
      const ragRes = await retrieveAndGenerate(`Cẩm nang du lịch ${resolvedDest}`);
      resolvedRag = ragRes?.text || '';
    } catch {
      resolvedRag = '';
    }
  }

  const { places, routeOptimized } = await fetchOptimizedDbPlaces(resolvedDest, resolvedDuration * 3, deps);
  publishMetric({
    namespace: 'TravelShare/AI',
    metricName: 'BedrockInvokeLatencyMs',
    value: Date.now() - startedAt,
    unit: 'Milliseconds'
  });

  return buildAwsNativeTripJson({
    prompt,
    destination: resolvedDest,
    duration: resolvedDuration,
    ragText: resolvedRag,
    places,
    isVision: false,
    routeOptimized
  });
}

/**
 * Visual Trip Planner via Amazon Rekognition (DetectLabels + DetectText) + MongoDB Places
 * + Amazon Location Routes v2 + Amazon S3 RAG (replacing Bedrock Multimodal).
 * Supports local testing via deterministic mock output when AWS is not enabled.
 */
export async function invokeBedrockMultimodal(
  imageBase64,
  mediaType = 'image/jpeg',
  textPrompt,
  { maxTokens = 1500, modelId = awsConfig.bedrockModelId, userPrompt, duration, ragText = '', deps = {} } = {}
) {
  if (!isAWSEnabled() && !deps.rekognitionClient && !deps.forceAwsNative) {
    console.info('[Bedrock Vision Mock] Returning mock multimodal trip plan');
    return buildMockTripJson(textPrompt, true);
  }

  if (awsConfig.aiProvider === 'bedrock' && !deps.rekognitionClient && !deps.forceAwsNative) {
    try {
      const startedAt = Date.now();
      const cleanBase64 = String(imageBase64 || '').replace(/^data:image\/\w+;base64,/, '');
      const client = new BedrockRuntimeClient({ region: awsConfig.region });
      const command = new InvokeModelCommand({
        modelId,
        contentType: 'application/json',
        body: JSON.stringify({
          anthropic_version: 'bedrock-2023-05-31',
          max_tokens: maxTokens,
          messages: [{
            role: 'user',
            content: [
              {
                type: 'image',
                source: { type: 'base64', media_type: mediaType, data: cleanBase64 }
              },
              { type: 'text', text: textPrompt }
            ]
          }]
        })
      });

      const response = await client.send(command);
      publishMetric({
        namespace: 'TravelShare/AI',
        metricName: 'BedrockInvokeLatencyMs',
        value: Date.now() - startedAt,
        unit: 'Milliseconds'
      });
      return extractAnthropicText(response.body);
    } catch (err) {
      console.warn('[AWS Vision] Bedrock multimodal failed, falling back to Amazon Rekognition + Location:', err.message);
    }
  }

  const startedAt = Date.now();
  const visionSignals = await analyzeImageBytes(imageBase64, deps);
  const resolvedDest = inferDestinationFromSignals({
    prompt: userPrompt ?? textPrompt,
    detectedTexts: visionSignals.detectedTexts,
    detectedLabels: visionSignals.labels
  });
  const resolvedDuration = duration || detectDurationFromPrompt(textPrompt);

  let resolvedRag = ragText;
  if (!resolvedRag) {
    try {
      const ragRes = await retrieveAndGenerate(`Cẩm nang du lịch ${resolvedDest}`);
      resolvedRag = ragRes?.text || '';
    } catch {
      resolvedRag = '';
    }
  }

  const { places, routeOptimized } = await fetchOptimizedDbPlaces(resolvedDest, resolvedDuration * 3, deps);
  publishMetric({
    namespace: 'TravelShare/AI',
    metricName: 'BedrockInvokeLatencyMs',
    value: Date.now() - startedAt,
    unit: 'Milliseconds'
  });

  return buildAwsNativeTripJson({
    prompt: textPrompt,
    destination: resolvedDest,
    duration: resolvedDuration,
    ragText: resolvedRag,
    places,
    detectedLabels: visionSignals.labels,
    detectedTexts: visionSignals.detectedTexts,
    isVision: true,
    routeOptimized
  });
}

export default {
  invokeBedrockText,
  invokeBedrockMultimodal,
  analyzeReviewsSentiment
};
